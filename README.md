# Markedown

**An evidence-first agentic brand operating system.** Markedown ingests real company websites, PDFs, Office decks, design portals, and social profiles, distills them into a provenance-backed brand brain (`master_brand.json` v2 + `DESIGN.md` + Brand Knowledge Graph), and powers an interactive **Brand Platform**, a 21-tool multimodal **Copilot**, and an 8-pipeline **Creation Studio** behind one unified URL (`http://localhost:8000`).

> **Architecture deep dive:** See [ARCHITECTURE.md](./ARCHITECTURE.md) for data flows, schemas, LangGraph topologies, model routing, storage layers, security controls, and empirical research traceability.

| Track | App & Default Port | Core Focus | Owner |
| :--- | :--- | :--- | :--- |
| **Track 1 · Onboarding** | `onboarding/` (`:3100`, Docker `:4310`) | Voice & URL brand intake, deterministic PDF/Office/Web/Social extraction, conflict resolution, `DESIGN.md` & v2 brand synthesis | Sebastian |
| **Track 2 · Brand Platform** | `platform/` (`:3200`, Docker `:4320`) | v2.0 Brand Identity Studio, per-document Design Systems, Asset Studio, Brand Graph, Memory governance, and 21-tool multimodal Copilot | Ivan |
| **Track 3 · Agentic Engine & Unified Hub** | `presentation/` (`:8000`) | Unified 3-track Command Hub, 8 LangGraph generation pipelines, FigmaEval / Firewall / Adaptive Themes, Brand Knowledge Graph & Surface Drift Crawler | Lucas |
| **Shared Data & Research** | `db/` (`:8123`), `research/` | 10-table ClickHouse data plane, local SQLite FTS5 Graph-RAG + Qontext memory, and empirical extraction/DesignSpecs benchmarks | Team |

---

## How Markedown Works

```mermaid
flowchart LR
    Sources["Real Brand Sources\nWebsites · PDFs · PPTX/DOCX\nInstagram · Firecrawl · Voice"]
    --> T1["1. Onboarding (:3100)\nDeterministic Measurement\nConflict Resolution & Synthesis"]

    T1 --> Brain[("Shared Brand Brain\nmaster_brand.json v2 · DESIGN.md\nClickHouse · SQLite FTS5 · Qontext")]

    Brain <--> T2["2. Brand Platform (:3200)\n8-Tab v2 Brand Kit · Brand Graph\nAsset Studio · 21-Tool Copilot"]

    Brain <--> T3["3. Creation Studio & Engine (:8000)\nUnified Hub · 8 LangGraph Pipelines\nBrand Knowledge Graph · Firewall"]

    T3 --> Out["Brand-Locked Artifacts\nHTML5 Decks · A4 Docs · Collateral\nLanding Pages · Merch · SVGs · Reels"]

    Out -.->|"HITL Approvals, Edits & New Rules"| Brain
```

1. **Measure first, guess never:** Deterministic parsers read actual hex/CMYK/spot inks, strokes, margins, CSS custom properties, Office themes, and logos before any LLM runs.
2. **Resolve conflicts with proof:** When sources disagree, Markedown renders side-by-side miniature slides so an owner picks Option A, Option B, or *"Both, on purpose"* (creating context-scoped brand variants).
3. **Generate with non-overridable guardrails:** Every generated deck, document, landing page, merch pack, SVG, visual, or motion reel passes through deterministic compliance gates, vision critique, FigmaEval scoring, and optional human checkpoints before shipping.
4. **Learn in a closed loop:** Every edit, approval, or revision rule updates `master_brand.json`, recompiles `DESIGN.md`, refreshes the Brand Knowledge Graph, and syncs across ClickHouse, local SQLite Graph-RAG, and Qontext.

---

## Quickstart

Markedown boots out of the box with **zero API keys** (all extractors, local fallbacks, and offline deterministic generators work without external credentials). Add `GEMINI_API_KEY` (or run local Ollama) to enable live Gemini reasoning, Nano Banana image editing, and Vision QA.

### Option A · Unified Studio (One Command — Recommended)

Runs all three tracks locally and serves the unified **Markedown Command Hub** at **`http://localhost:8000`**:

```bash
# 1. Optional: configure API keys (Gemini, Gradium voice, Tavily, Qontext)
cp .env.example .env

# 2. First-time Python environment for Track 3 (:8000)
python3 -m venv .venv
.venv/bin/pip install -r presentation/requirements.txt

# 3. Boot all 3 tracks (adds npm install on first run)
./start.sh --install

# Subsequent runs:
./start.sh                 # Hybrid local fallback mode (no Docker required)
./start.sh --with-db       # Also starts local ClickHouse (:8123) via Docker
./start.sh --engine-only   # Starts only the Unified Studio & Engine (:8000)
```

### Option B · Docker Compose Stack

```bash
cp .env.example .env

# Starts all 4 services: ClickHouse (:8123), Unified Studio & Engine (:8000),
# Onboarding (:4310), and Brand Platform (:4320) with persistent volumes
docker compose up --build
```

### Service & Port Map

| Service | Local (`./start.sh`) | Docker Compose | Purpose |
| :--- | :--- | :--- | :--- |
| **Unified Studio & Agentic Engine** | `http://localhost:8000` | `http://localhost:8000` | Single entry point embedding all 3 tracks + Creation Studio + Brand Graph + Governance |
| **Track 1 · Onboarding** | `http://localhost:3100` | `http://localhost:4310` | Standalone Voice & URL Onboarding app |
| **Track 2 · Brand Platform** | `http://localhost:3200` | `http://localhost:4320` | Standalone Brand Kit, Design Systems, Assets, Brand Graph, Memory & Copilot |
| **ClickHouse** | `http://localhost:8123` | `http://localhost:8123` (`/play`) | Shared database (`markedown` / `markedown` / DB `markedown`) |

---

## Features Implemented

### Track 1 · Voice & Evidence Onboarding (`onboarding/`)

A Next.js 16 + TypeScript intake studio with zero external AI SDK dependencies that converts raw company materials into a verified brand specification.

- **Dual-Path Entry & Live Provider Switching:** Start via **Text & Website URL Quick-Start** (with domain normalization and preset chips) or **Voice-Guided Onboarding** (Gradium realtime WebSocket ASR/TTS with automatic browser Web Speech API fallback). Switch live between **Google Gemini** (`gemini-4-neon` / `gemini-4-hydrogen`) and local **Ollama / DGX Spark** (`qwen3.8:27b` / `qwen3.5:9b` / `gemma4:12b`).
- **Deterministic Multi-Source Extraction:**
  - **PDFs (up to 40 MB):** MuPDF WASM parser extracts sRGB-converted fills and strokes (fixing CMYK and named spot inks such as Pantone/RAL), margins, text runs, typography, prose-declared color notations, scanned-page histograms, deduplicated thumbnails, and corner/repeating logo crops.
  - **Office Files (PPTX / POTX / DOCX / DOTX):** Zero-dependency hardened ZIP + XML reader extracts slide themes, masters, styles, shape fills, and fonts.
  - **Live Web Pages & Design Portals:** Headless Chrome driven directly over Chrome DevTools Protocol (CDP) measures computed DOM styles, typography scales, corner radii, dark/light surfaces, `:root` CSS custom properties (`var()` resolution), favicons, and header logo candidates.
  - **Same-Domain Brand Page Discovery:** Polite crawler (`robots.txt`, homepage links, 9 brand/press/docs subdomains, `sitemap.xml`) locates official guidelines and press kits automatically.
  - **Optional Web Enrichment:** Tavily company research + 848-category ChatGPT business taxonomy classification, Firecrawl branding scans (non-authoritative supplemental evidence), and Apify Instagram extraction (flat graphic color pixel analysis and first-person voice cues, with built-in mock fixtures).
- **Evidence Scoring, Conflict Resolution & Context Variants:**
  - Scores every candidate color and font deterministically by written declaration, source authority, area share, and role weight; clusters near-identical shades with CIEDE2000 (`ΔE00 < 2`).
  - Renders genuine conflicts as **side-by-side miniature slide comparisons** under a configurable `QUESTION_BUDGET` (default `10`), parking low-priority items until requested.
  - Detects when disagreements split cleanly by **business unit, audience, channel, locale, or document type**, offering *"Both, on purpose"* to record scoped **Brand Variants** (`markedown.variants/v0.1`) instead of discarding valid tokens.
- **Verbatim Guide Rules & Voice Review:** Extracts exact rule sentences and quoted voice statements from brand guides; owners explicitly mark each item **Confirm**, **Unsure** (never exported as active), or **Drop**.
- **Per-Document Design Systems & Interactive Element Picker:** Generates true-to-scale visual wireframes across **12 document archetypes** with live drift detection against uploaded examples. Clicking any slot opens a source-measured **Element Picker** to override colors, fonts, or logos for a single document or across all documents (`*`).
- **Proof Slide, Thin-Brand Advisor & Identity Enrichment:**
  - **Proof Card:** Renders a live 16:9 brand slide, detects missing fonts and WCAG contrast issues, and batch-confirms uncontested tokens in one click.
  - **Thin-Brand Direction Advisor:** Pure-code advisor triggers when evidence is sparse and proposes 3 of 6 tailored visual directions with OKLCH/WCAG palette repair.
  - **Identity & Depth (Step 5):** Live 6-pillar readiness meter, 2-call grounded LLM synthesis (with deterministic offline fallback), and 7 keyboard-accessible tabs for editing voice sliders, personas, messaging pillars, competitors, company/legal imprint, flagship offerings, and 4-scope rules.
  - **6-Lens Brand Advisor & Exports:** Inline alignment scoring with 1-click fixes, plus exports for `master_brand.json` (v1 strict, enriched v2.0, and W3C DTCG 2025.10 `?v=2`), full audit profile, per-document design systems, and truthful `DESIGN.md` (derived values go to `## Known Gaps`, never frontmatter).

---

### Track 2 · Brand Platform & Multimodal Copilot (`platform/`)

An Attio-inspired cool blue-grey Next.js 16 workspace for governing multiple brands, inspecting evidence, generating visual assets, and collaborating with a tool-calling AI strategist.

- **Multi-Brand Workspace & Auto-Seeding:** Pre-seeds real examples (`telli`, `mustermann-prazisionstechnik`, `deutsche-bahn`, `zalando`) from `onboarding/local-examples/` and `presentation/data/` while reading live brands from ClickHouse (with an automatic 10-second offline circuit-breaker fallback). Includes `⌘K` / `Ctrl+K` **Global Search** across 14 entity groups (including `Brand graph`).
- **8-Tab v2.0 Brand Identity Studio (`/brand-kit`):**
  1. **Overview & Core:** 6-pillar readiness ring, file health bar, inline field editing, palette, typography previews, document plan, and source evidence viewer (`SourceViewer` toggles live PDF/web view vs. extracted measurements).
  2. **Strategy & ICP:** Full CRUD + Copilot drafting for buyer personas, messaging pillars, and competitor positioning.
  3. **Voice & Locale:** 4-axis tone sliders (Formality, Technicality, Boldness, Warmth), preferred/banned phrases, live *"Rewrite Copy with Copilot"*, and locale/print rules (DIN 5008 / ISO A4 / US Letter).
  4. **Company & Legal:** Legal entity, commercial register, VAT ID, boilerplates, certifications, and flagship offerings.
  5. **Color System:** 1-click OKLCH 50–950 tonal ramps, CMYK/Pantone/RAL print swatches, live WCAG 2.2 pairing matrix, dark mode stage, and data-viz palette.
  6. **Spatial & Grammar:** 4 1-click style archetype presets, live component token preview rendered in active brand colors/fonts, photography/iconography/logo/motion guidelines.
  7. **Brand Advisor:** 6-lens audit backed by `:8000/api/advisor/advise` (with offline local fallback) and 1-click **"Apply Fix"** patches.
  8. **Rules:** 4-scope rule editor (`presentation`, `visual`, `document`, `copywriting`) plus avoided colors and fonts.
- **Brand Bundle Export & Import:** 1-click modal exporting `master_brand.json`, live or offline-compiled `DESIGN.md`, and CSS-injection-safe `tokens.css`; validates v1/v2 JSON imports (up to 2 MB, prototype-pollution safe) with an itemized diff and readiness delta preview before saving.
- **Design Systems, Artifacts & Asset Studio:**
  - `/design-systems`: Master-detail per-document specifications with copyable `:root` CSS variables, contrast-checked wireframe blocks, and drift warnings.
  - `/artifacts`: 7-category filterable catalog with pending-review badges and a 4-viewport **`ArtifactViewer`** (`Fit`, `A4`, `Desktop`, `Mobile`) showing detected brand tokens and Critic findings.
  - `/assets`: Nano Banana / Gemini Image Asset Studio with 1-click **"Generate Starter Visual Pack"** (`hero_image`, `logo_light`, `logo_dark`), custom prompts across 5 asset kinds, reference image conditioning, and a structured `background_images` catalog.
  - `/memory`: Searchable 4-scope rule governance, pause/resume toggles, inline editing, avoided token lists, quick link to `/brand-graph`, and activity/sync feed.
  - `/brand-graph`: Native interactive **Brand Knowledge Graph** workspace powered through `/api/engine` (auto-syncs brands on `404`), featuring 5 KPI tiles, the 6-layer swimlane graph across 4 lenses (`Lineage`, `Conflicts & Drift`, `What-If Blast Radius`, `Surface Map`), What-If hex patch simulation, External Surface Drift Crawler, Local SQLite FTS5 memory search/rule ingest, and direct **"Ask Copilot"** node handoff.
  - `/integrations`: Preview roadmap directory for external AI assistants and coding agents (Gemini marked *In progress*; Claude, ChatGPT, Claude Code, Codex marked *Planned* — preview UI only).
- **Streaming Multimodal Copilot (`Copilot`):**
  - Accepts **text**, **voice** (Gradium realtime WS or Gemini audio transcription), and **up to 4 reference images** (drag/drop, paste, SVG rasterization).
  - Runs up to 10 streaming NDJSON turns across **21 Gemini tools** to inspect evidence, audit contrast, edit any v2 brand pillar, generate images, run Brand Advisor checks, and launch any of the 8 generation pipelines on `:8000`.
  - Features a **Guided Brand Deepening Interview** (walks through weak pillars below 85% with quick-reply chips), inline sandboxed HTML/SVG preview cards, and interactive **HITL `WorkflowRunCard`** widgets to **Approve & Publish** or **Request Revision** (optionally saving feedback as a permanent brand rule).

---

### Track 3 · Unified Studio, Agentic Engine & Brand Knowledge Graph (`presentation/`)

A FastAPI + LangGraph + zero-build SPA backend (`:8000`) that hosts the **Unified Command Hub** (embedding Track 1 and Track 2 seamlessly with `?embed=1` double-chrome elimination and origin-checked `postMessage` sync) and runs all generation, evaluation, governance, and graph intelligence workloads.

#### 8 Production Generation Pipelines

All 8 pipelines run through one **10-node LangGraph Unified Workflow Engine** with live SSE progress streaming, durable SQLite + ClickHouse run storage, **3 review modes** (`autonomous`, `final_approval`, `staged_checkpoints`), **5 HITL actions** (`approve`, `revise`, `edit_plan`, `swap_base_image`, `reject`), Before/After visual diff scrubbing, and bounded auto-repair loops:

| Pipeline | What It Generates | Actual Output Formats |
| :--- | :--- | :--- |
| **`presentation`** | Narrative-planned 16:9 brand decks across 12 slide archetypes with Vision QA and single-slide conversational regeneration | Standalone keyboard-navigable HTML5 deck (`@media print` PDF CSS) + Slide JSON AST + PNG/SVG visuals |
| **`business_document`** | 13 commercial and corporate document types (Offers, Invoices, Datasheets, Delivery Notes, Business Letters, Email Signatures, etc.) across 6 layouts with automated subtotal/VAT/total math checks | Print-ready A4 HTML (`@page` CSS; 560px compact HTML for email signatures) + JSON metadata |
| **`sales_collateral`** | Executive one-pagers, 3-dimension competitor battlecards, and customer case studies | Print-ready A4 HTML + JSON |
| **`landing_page`** | Responsive marketing pages with device-mockup hero compositing | Responsive HTML + composited PNG hero visual |
| **`merch_pack`** | Branded merchandise packs & lookbooks across 7 silhouettes, backed by 12 curated blank studio PNG templates + custom uploads and Hex/CMYK/Pantone print specs | Print-CSS HTML lookbook + composited PNG/SVG mockups + JSON specs |
| **`brand_svg`** | Neon SVG Studio across 6 categories (`system_architecture`, `editorial_illustration`, `technical_blueprint`, `data_infographic`, `social_card`, `logo_lockup`) | Security-sanitized `.svg` vectors (+ Pillow PNG rasterization for Vision QA) |
| **`visual_asset`** | Nano Banana visual harmonization, logo compositing, blank-template placement, and conversational micro-edits | `.png` / `.jpg` / `.webp` |
| **`motion_reel`** | Animated title slide loops, merch reels, and interactive worlds via Veo 3 / Genie 4 with offline 60fps fallback | Veo 3 `.mp4` or offline 60fps SMIL `.svg` + interactive HTML5 player |

#### Design Intelligence, Quality Gates & Multimodal Editions

- **Tiered Gemini Decision Router:** Combines deterministic checks, Vision Critic, Market Appeal Critic, and FigmaEval into a weighted composite verdict (`APPROVE`, `AUTO_REVISE`, `ESCALATE_TO_HUMAN`, `REJECT`) backed by **3 non-overridable guardrails** (blockers can never approve; revision budget is strictly bounded; low confidence auto-escalates to a human).
- **4-Gate Compliance Firewall:** Audits color lock (`CIEDE2000 ΔE00 <= 2.0`), typography compliance, voice/copy guardrails, and WCAG contrast, issuing a **SHA-256 `ComplianceCertificate`**.
- **FigmaEval 22-Criterion Evaluator:** Enforces a non-overridable **`G0` blank/broken render gate** (score `0` on failure) plus 22 rubric criteria across 6 dimensions (53-point scale) emitting defect-localized repair directives.
- **DB UX Adaptive Theme Engine:** Generates 15-step HSLuv luminance ramps (`0..14`) across 7 families, 40+ light/dark speaking tokens, and 3 density tonalities (`functional`, `regular`, `expressive`), exported as CSS, Style Dictionary JSON, and W3C DTCG 2025.10 JSON.
- **DesignSpecs v0.4 Validator & 10-File Brand Kit Builder:** Detects unconfirmed Tailwind/Bootstrap/Material/iOS framework defaults, audits `DESIGN.md` against `@google/design.md@0.4.0`, and compiles a 10-file portable design kit (`DESIGN.md`, `DESIGN.v04.md`, `brand-tokens.css`, `adaptive-theme.css`, `adaptive-theme.json`, `tailwind.brand.config.js`, `design-tokens.w3c.json`, `sebastian-tokens.json`, `wcag-audit.json`, `component-library.html`).
- **Strategic Critics & Multimodal Helpers:** 6-Lens **Brand Advice Agent** with grounded Strategy Chat, 5-Pillar **Brand Completeness Audit**, buyer-persona **Market Appeal Critic**, sub-300ms **Inline Copy Tweaker** (6 rewrite actions), and **Live Voice Advisor** (`gemini-omni-1.2-flash` + WAV chime).

#### Brand Knowledge Graph, Surface Drift Crawler & Local Graph-RAG

- **6-Layer Brand Knowledge Graph (`Brand Graph` in Unified Studio & `/brand-graph` in Brand Platform):** Connects `source -> unit_variant -> token -> rule -> design_system -> artifact` via 8 typed edge kinds (`evidences`, `drifts_from`, `contradicts`, `contrast_pair`, `constrains`, `forbids`, `inherits_overrides`, `governs`). Includes 5 diagnostic lenses (`all`, `lineage`, `conflicts`, `blast_radius`, `surface_map`), fragile-hub and rogue-color detection, and an interactive **What-If Patch Simulator** predicting blast radius and WCAG contrast flips before editing a token.
- **External Platform Surface Drift Crawler:** SSRF-hardened crawler inspects a live company URL and discovered sub-pages (`pricing`, `docs`, `careers`, etc.), computes rogue hex drift against brand DNA, clusters surfaces into `on_brand` / `minor_drift` / `off_brand_outlier`, and merges findings directly into the Brand Graph.
- **3-Tier Brand Memory:** Writes canonical brand markdown and graph episodes to **Local SQLite WAL + FTS5 BM25 Graph-RAG** (`1–2` hop traversal, zero API keys required), mirrors brands/artifacts/runs to **ClickHouse**, and optionally syncs with **Qontext Cloud** when `QONTEXT_API_KEY` is set.

---

### Empirical Research Foundation (`research/`)

Production thresholds, validation checks, and schema contracts are grounded in three reproducible studies tracked in `research/`:

| Research Track | Corpus / Scope | Direct Production Impact |
| :--- | :--- | :--- |
| **`research/design-md-leverage/`** | 36,906 `DESIGN.md` files (17,058 unique) | Exposed 66.1% prose-vs-token hex contradictions and 48.7% unfixed lint warnings; directly drives `onboarding/src/lib/design-md.ts` truthfulness rules and `presentation/src/design_tools/designspecs_validator.py`. |
| **`research/sector-design-md/`** | 701 companies mapped to 21 sectors | Generates `onboarding/data/sector-design-patterns.json`, providing non-evidential background calibration hints strictly gated to `strong` coverage tiers. |
| **`research/spark/`** | 8 parallel reports + ~290 DGX Spark Ollama runs + 23 PDFs + 3 Office files | Produced MuPDF sRGB/stroke fixes, pure-TS Office XML parsing, `qwen3-vl` thinking prefill workaround, `master_brand.v2.schema.json` (W3C DTCG 2025.10), and empirical OKLCH derivation constants. |

---

## Repository Layout

```text
Markedown/
├── start.sh                     # One-command 3-track launcher (:8000 + :3100 + :3200 + optional ClickHouse)
├── docker-compose.yml           # Full 4-service stack: ClickHouse, Presentation (:8000), Onboarding (:4310), Platform (:4320)
├── .env.example                 # Shared root environment template (boots with zero keys)
├── README.md                    # Project overview, feature map & quickstart (this file)
├── ARCHITECTURE.md              # Deep-dive system architecture, diagrams, contracts & security model
├── db/
│   └── init/01_schema.sql       # ClickHouse DDL (10 ZSTD-compressed tables)
├── scripts/
│   └── verify_unified.sh        # Full 3-track verification gate (Ruff, Pytest, Typecheck, Tests, Builds)
├── onboarding/                  # Track 1 · Next.js 16 Voice & Evidence Onboarding (:3100)
│   ├── src/app/api/             # 21 API route handlers (25 HTTP endpoints)
│   ├── src/components/          # Onboarding cards, Proof Slide, Element Picker, Guide & Inspector
│   ├── src/lib/                 # MuPDF, Office XML, Chrome CDP, Firecrawl, Apify, Scoring, Variants, v2 & DESIGN.md
│   ├── data/                    # 848-category taxonomy, 12 doc archetypes, 701-company sector patterns, 6 advisor directions
│   ├── fixtures/ & local-examples/  # Ground-truth benchmarks (telli, deutsche-bahn, zalando) & mock fixtures
│   └── tests/                   # 51 offline Node test files
├── platform/                    # Track 2 · Next.js 16 Brand Platform & Copilot (:3200)
│   ├── src/app/                 # 9 workspace pages (incl. /brand-graph) + 12 API routes (incl. SSRF-safe :8000 proxy)
│   ├── src/components/          # Attio UI, 8-tab brand-builder/*, BrandGraphPage, Copilot, ArtifactViewer, GlobalSearch
│   ├── src/lib/                 # 21 Copilot tools, Docker-aware engine-url, ClickHouse fallback, seeding, Nano Banana, bundle export
│   └── tests/                   # Offline Node test suites (chat image security + v2 brand builder)
├── presentation/                # Track 3 · FastAPI + LangGraph Engine & Unified Studio (:8000)
│   ├── src/api/                 # FastAPI server + 6 sub-routers (63 HTTP routes + OWASP security middleware)
│   ├── src/agents/              # 10-node Presentation DAG, Brand Advisor, Market Appeal Critic, 9 Gemini tools
│   ├── src/workflows/           # 10-node Unified Workflow Engine, Decision Router, Run Store & 8 pipeline adapters
│   ├── src/design_tools/        # Brand Knowledge Graph, Surface Crawler, FigmaEval, DB UX Themes, Firewall, Kit Builder
│   ├── src/generators/ & src/renderers/  # HTML5 decks, 13 business docs, collateral, landing pages, merch, 6 SVGs
│   ├── src/multimodal/          # Gemini 4 / Nano Banana / Vision Critic / Inline Copy / Veo 3 / Genie 4 / Live Voice
│   ├── src/context/             # Brand Store, ClickHouse bridge, Local SQLite FTS5 Graph-RAG, Qontext client
│   ├── src/ui/                  # Zero-build Unified Studio SPA (7 views + 6 modular JS controllers)
│   ├── assets/base_templates/   # 12 curated blank studio PNG templates + manifest.json
│   └── tests/                   # 14 offline pytest suites (146 test functions incl. Aikido SAST security tests)
└── research/                    # Reproducible empirical studies (design-md-leverage, sector-design-md, spark)
```

---

## Configuration

Copy `.env.example` to `.env` at the repository root. Every track loads `.env` cleanly and operates in local fallback mode when optional variables are omitted:

| Variable(s) | Required? | Purpose |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Optional (Recommended) | Enables Gemini 4 / 3.1 reasoning, Copilot tools, Nano Banana image generation/editing, and Vision QA across all 3 tracks |
| `MODEL_PROVIDER` | Optional (`gemini` default) | Switches Track 1 between `gemini` and local Ollama (`spark`) |
| `SPARK_OLLAMA_URL` | Optional | Local Ollama or DGX Spark URL (`http://localhost:11434` or `http://host.docker.internal:11434`) |
| `CLICKHOUSE_URL`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_DB` | Optional | Shared ClickHouse data plane (defaults to `http://localhost:8123`, `markedown`/`markedown`/`markedown`; falls back locally when offline) |
| `GRADIUM_API_KEY`, `GRADIUM_VOICE_ID`, `GRADIUM_LANGUAGE` | Optional | Realtime WebSocket voice ASR/TTS for Onboarding and Platform Copilot (falls back to browser speech / Gemini transcription) |
| `TAVILY_API_KEY` | Optional | Keyed web research during company onboarding (falls back to keyless mode or user description) |
| `FEATURE_BRAND_IMPORT`, `FIRECRAWL_API_KEY`, `APIFY_API_KEY` | Optional | Live Firecrawl branding scans and Apify Instagram imports (both ship with offline mock fixtures) |
| `QONTEXT_API_KEY`, `QONTEXT_WORKSPACE_ID` | Optional | Remote Qontext Cloud sync (always backed by local Markdown + SQLite FTS5 Graph-RAG) |

---

## Testing & Verification

Run the full 3-track offline verification gate (Ruff lint, 14 Python pytest suites, 4 `DESIGN.md` fixture lint checks, Onboarding TypeScript/tests/CIEDE2000/build, and Platform TypeScript/tests/build):

```bash
./scripts/verify_unified.sh
```

Or run individual track checks directly:

```bash
# Track 3 · Presentation Engine (14 pytest files, 146 tests — 100% offline deterministic)
.venv/bin/ruff check --select E,F,W,I --ignore E501 presentation/src presentation/tests
(cd presentation && ../.venv/bin/pytest -q)

# Track 1 · Onboarding (51 offline test files + CIEDE2000 verification + Next.js build)
npm --prefix onboarding run typecheck
npm --prefix onboarding test
npm --prefix onboarding run check:color
npm --prefix onboarding run build

# Track 2 · Brand Platform (TypeScript + offline unit suites + Next.js build)
npm --prefix platform run typecheck
npm --prefix platform test
npm --prefix platform run build
```

---

## License

Licensed under the [Apache License 2.0](./LICENSE).
