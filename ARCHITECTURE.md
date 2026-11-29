# Markedown Architecture

This document explains how Markedown works under the hood across its three runtime applications (`onboarding/`, `platform/`, `presentation/`), shared persistence layer (`db/` + SQLite FTS5 + Qontext), canonical brand contracts, LangGraph orchestration pipelines, design-intelligence evaluators, and security boundaries.

For quickstart commands and a high-level feature overview, see [README.md](./README.md).

---

## 1. Architectural Principles

Five core design rules hold across every subsystem in this repository:

1. **Deterministic code measures; LLMs label, interpret, and synthesize.** PDF color spaces, Office XML themes, DOM computed styles, CIEDE2000 color distances, OKLCH ramps, WCAG/APCA contrast ratios, and commercial invoice math are computed strictly in deterministic code. Language and vision models are invoked only where semantic interpretation or creative synthesis is genuinely required.
2. **Explicit provenance over silent guessing.** Every brand field carries a trust status (`confirmed`, `declared`, `measured`, `css_variable`, `picked_by_model`, `social_profile`, `brand_scan`, `ai_synthesized`, `derived`, `not_found`). Derived or fallback values never enter `DESIGN.md` token frontmatter and are routed to `## Known Gaps`.
3. **Non-overridable verification gates.** Downstream generation quality does not rely on prompt compliance alone. FigmaEval `G0`, the 4-Gate Compliance Firewall (`ΔE00 <= 2.0`, WCAG AA), commercial math checks, and the Gemini Decision Router's 3 hard guardrails cannot be overridden by an LLM verdict.
4. **Hybrid local-first resilience.** ClickHouse, Gemini, Ollama/Spark, Qontext Cloud, Gradium, Tavily, Firecrawl, and Apify are all optional enhancements. Every integration degrades cleanly to an offline circuit-breaker, local SQLite store, or deterministic fallback so the full stack boots and passes tests with zero external keys.
5. **Independent services unified behind one shell.** Each track runs as a standalone web service (`:3100`, `:3200`, `:8000`) and can also operate embedded inside the Unified Command Hub (`:8000`) via `?embed=1` chrome suppression, origin-checked `postMessage` synchronization, shared ClickHouse tables, and an SSRF-safe reverse proxy.

---

## 2. System Topology & Runtime Boundaries

```mermaid
flowchart TB
    User["User Browser\nSingle Entry: http://localhost:8000"]

    subgraph UnifiedHub ["Track 3 · Unified Studio & Agentic Engine (presentation/ :8000)"]
        SPA["Zero-Build Unified SPA\n7 Views · ⌘K Palette · SSE Stepper"]
        FastAPI["FastAPI Server (63 HTTP Routes)\nOWASP Headers · CORS · Aikido Security"]
        WF["Unified 10-Node Workflow Engine\n8 Pipeline Adapters · Decision Router"]
        PresDAG["10-Node Presentation LangGraph DAG"]
        Intel["Design Intelligence Stack\nFigmaEval · DB UX Themes · Firewall\nDesignSpecs v0.4 · Brand Advisor · Kit Builder"]
        Graph["Brand Knowledge Graph (6 Layers)\nWhat-If Simulator · Surface Drift Crawler"]
    end

    subgraph Track1 ["Track 1 · Voice & Evidence Onboarding (onboarding/ :3100)"]
        OnbUI["Next.js 16 App + Voice Engine\n(?embed=1 suppresses standalone chrome)"]
        OnbAPI["21 API Routes (25 HTTP Endpoints)\nPer-Session Lock · Same-Origin Guard"]
        Extract["Deterministic Extractors\nMuPDF WASM · Office ZIP/XML · Chrome CDP\nCSS Tokens · Firecrawl · Apify Instagram"]
    end

    subgraph Track2 ["Track 2 · Brand Platform & Copilot (platform/ :3200)"]
        PlatUI["Next.js 16 Attio-Style Workspace\n9 Pages · 8-Tab Brand Kit · Brand Graph"]
        PlatAPI["12 API Routes\nSSRF-Safe /api/engine/[...path] Proxy"]
        Copilot["Streaming NDJSON Copilot\n21 Gemini Tools · HITL Workflow Cards"]
    end

    subgraph DataPlane ["Persistence & Memory Layer"]
        CH[("ClickHouse (:8123)\n10 ZSTD Tables (markedown DB)")]
        SQLiteGraph[("Local SQLite WAL + FTS5\nbrand_graph.sqlite (5 Tables)")]
        SQLiteRuns[("Durable Workflow Store\noutputs/pipeline_runs/runs.db + JSON")]
        Qontext["Qontext Cloud\n(Optional Remote Sync)"]
    end

    subgraph Providers ["Optional AI & External Providers"]
        Gemini["Google Gemini API\nGemini 4 · 3.1/3.5 · Nano Banana · Veo 3"]
        Spark["Local Ollama / DGX Spark\nqwen3.8 · qwen3.5 · gemma4 · qwen3-vl"]
        VoiceExt["Gradium Realtime WS\nTavily · Firecrawl · Apify"]
    end

    User --> SPA
    SPA <-->|"iframe (?embed=1) + postMessage"| OnbUI
    SPA <-->|"iframe (?embed=1) + postMessage"| PlatUI
    SPA <-->|"REST + Live SSE"| FastAPI

    OnbUI --> OnbAPI --> Extract
    PlatUI --> PlatAPI --> Copilot

    OnbAPI -->|"POST /api/brand/sync\nPOST /api/advisor/advise"| FastAPI
    PlatAPI -->|"POST /api/brand/sync\n11-Prefix Streaming Proxy"| FastAPI

    FastAPI --> WF & PresDAG & Intel & Graph

    OnbAPI <-->|"Primary DB\n(globalThis Fallback)"| CH
    PlatAPI <-->|"Primary DB\n(10s Circuit-Breaker)"| CH
    FastAPI <-->|"Mirror & Fallback"| CH
    FastAPI <--> SQLiteGraph
    WF <--> SQLiteRuns
    FastAPI -.->|"Write-Always Local + Optional Remote"| Qontext

    OnbAPI & PlatAPI & FastAPI -.-> Gemini
    OnbAPI -.-> Spark
    OnbAPI & PlatAPI -.-> VoiceExt
```

### Cross-Track Synchronization Channels

| Channel | Mechanism | Direction | Purpose |
| :--- | :--- | :--- | :--- |
| **Shared ClickHouse** | HTTP client on `:8123` (`markedown` DB) | Bidirectional across all 3 tracks | Authoritative shared store for brands, design systems, `DESIGN.md`, sources, artifacts, chat history, telemetry, onboarding sessions, binaries, and workflow runs. |
| **Engine Sync Webhook** | `POST /api/brand/sync` | `:3100` & `:3200` -> `:8000` | Pushes updated `master_brand.json` to Track 3, triggering `DESIGN.md` recompilation/diffing, Brand Graph refresh, local SQLite Graph-RAG ingest, and Qontext sync. |
| **SSRF-Safe Engine Proxy** | `/api/engine/[...path]` | `:3200` -> `:8000` | Zero-buffering streaming proxy restricted via `platform/src/lib/engine-url.ts` to credential-free loopback or Docker Compose engine hosts (`localhost`, `127.0.0.1`, `presentation`, `host.docker.internal`), an 11-prefix allowlist (`api/workflows`, `api/advisor`, `api/brand`, `api/audit`, `api/generate`, `api/edit`, `api/workspace`, `api/health`, `api/holistic`, `outputs`, `base-templates`), and colon-safe graph node IDs under `api/brand/graph/neighborhood/*`. |
| **Embedded UI Bridge** | `window.postMessage` (origin-checked) | `:8000` <-> `:3100` / `:3200` | Synchronizes active brand (`markedown:select-brand`, `markedown:brand-updated`, `markedown:onboarding-updated`) and cross-track navigation (`markedown:navigate` supporting `hub`, `platform`, `studio`, `artifacts`, `governance`, `graph`) across allowed local and Docker ports (`8000`, `4320`, `4310`, `3200`, `3100`). |

### Docker Compose Runtime Topology (`docker-compose.yml`)

Running `docker compose up --build` starts all four services together with explicit readiness and volume persistence:

- **`clickhouse` (`:8123` / `:9000`):** Bootstraps `db/init/01_schema.sql` with persistent volume `clickhouse_data`.
- **`presentation` (`:8000`):** Waits for `clickhouse`, exposes a Python `/api/health` healthcheck, mounts `./onboarding/local-examples` read-only (`SEED_EXAMPLES_DIR`), persists generated outputs (`./presentation/outputs`) and SQLite/Markdown memory (`qontext_memory_data` -> `/app/presentation/data/qontext_memory`), and splits internal container URLs (`http://onboarding:3100`, `http://platform:3200`) from browser-reachable public URLs (`PUBLIC_ONBOARDING_URL=http://localhost:4310`, `PUBLIC_PLATFORM_URL=http://localhost:4320`).
- **`onboarding` (`:4310` -> `:3100`):** Connects to `clickhouse` and pushes brand syncs to `AGENT_ENGINE_URL=http://presentation:8000`.
- **`platform` (`:4320` -> `:3200`):** Waits for both `clickhouse` and healthy `presentation`, proxying `/api/engine/*` to `http://presentation:8000`.

---

## 3. End-to-End Lifecycle Flow

```mermaid
sequenceDiagram
    actor Owner as Brand Owner
    participant Onb as Track 1 · Onboarding (:3100)
    participant CH as ClickHouse (:8123)
    participant Plat as Track 2 · Platform (:3200)
    participant Eng as Track 3 · Engine (:8000)
    participant Mem as SQLite FTS5 & Qontext

    Owner->>Onb: Enter URL / upload PDF & Office / speak
    Onb->>Onb: Deterministic extract (MuPDF, Office XML, Chrome CDP)
    Onb->>Onb: Score evidence, cluster CIEDE2000, detect conflicts & scopes
    Owner->>Onb: Resolve A/B slides, confirm rules, synthesize Identity & Depth
    Onb->>CH: Persist brands, design_systems, design_md, sources, files
    Onb->>Eng: POST /api/brand/sync (master_brand.json)
    Eng->>Mem: Compile DESIGN.md + build Brand Graph + index FTS5 & Qontext

    Owner->>Plat: Refine v2 tokens or chat with 21-tool Copilot
    Plat->>CH: PATCH /api/brand (atomic v2Patch + revision event)
    Plat->>Eng: POST /api/brand/sync + optional POST /api/workflows/runs

    Owner->>Eng: Launch pipeline (or Copilot triggers via /api/engine proxy)
    Eng->>Eng: Unified 10-Node LangGraph (Plan -> Draft -> Gates -> Decision)
    Eng-->>Owner: Stream SSE progress + optional HITL Checkpoint Card
    Owner->>Eng: Approve or Request Revision (+ persist_as_brand_rule)
    Eng->>CH: Upsert workflow_runs & artifacts
    Eng->>Mem: Append episode, update master_brand.json & diff DESIGN.md
```

---

## 4. Canonical Data Contracts

All three tracks interoperate through a layered brand contract that maintains 100% backward compatibility with v1 keys while powering deep v2 brand governance and W3C DTCG token export.

```mermaid
flowchart LR
    V1["v1 Core Contract\nbrand_id · source_url · identity\nvisuals (colors, typography, assets)\nlearned_preferences"]
    --> V2["markedown.brand/v2.0 Enrichment\nmeta · personas · messaging_pillars\ncompetitors · voice_profile · locale_profile\ncompany_profile · legal · color_system (OKLCH/CMYK)\nspatial_and_surface · grammar · sonic_motion\n4-scope rules · 6-pillar completeness"]

    V2 --> DTCG["W3C DTCG 2025.10 (?v=2)\n3-Tier tokens (primitive · semantic · component)\n$extensions['app.markedown'] provenance\nmodes (light/dark · screen/print) · quality grade"]

    V2 --> Variants["Context Variants\nmarkedown.variants/v0.1\nresolve(unit, audience, channel, locale, doc_type)"]

    V2 --> DesignMD["DESIGN.md Exports\nOnboarding: strict-truth alpha frontmatter\nEngine: design.md/v1 + @google/design.md@0.4.0"]
```

### Provenance Trust Ladder

Every extracted or synthesized value tracks its origin in `onboarding.field_status` (v1/v2) and `$extensions["app.markedown"].status` (DTCG v2):

| Provenance Status | Meaning | Eligible for `DESIGN.md` Frontmatter? |
| :--- | :--- | :--- |
| `confirmed` | Explicitly approved by the owner (A/B decision, batch *"Looks right"*, or direct edit) | Yes |
| `declared` | Written explicitly in a brand guide or style specification (hex/CMYK/Pantone/font name) | Yes |
| `measured` / `css_variable` | Extracted deterministically from PDFs, Office XML, or live DOM / `:root` CSS variables | Yes |
| `picked_by_model` | Visual selection (such as logo crop pick) verified from measured candidates | Yes |
| `social_profile` / `brand_scan` | Supplemental low-authority signal from Instagram (`A=0.2`) or Firecrawl scan | Contextual only |
| `ai_synthesized` | Grounded LLM draft from Step 5 Identity & Depth synthesis before human sign-off | Marked as draft until confirmed |
| `derived` / `open_question` / `not_found` | Heuristic fill, unresolved conflict, or absent data | **Never** — exported under `## Known Gaps` |

---

## 5. Track 1 Internals: Onboarding & Extraction (`onboarding/`)

**Stack:** Next.js `16.4.6`, React `19.3.1`, TypeScript, `mupdf@1.28.6` (WASM), `@clickhouse/client` — zero third-party AI/scraping SDKs.

### Extraction & Synthesis Pipeline

```mermaid
flowchart TD
    In["1. Intake\nCompany Name / URL · Voice (Gradium/WebSpeech)\nPDF · PPTX/POTX · DOCX/DOTX · Web · Instagram"]
    --> Research["2. Research & Discovery\nTavily Lookup -> 2-Step 848-Category Taxonomy\nPolite Same-Domain Crawler (<=30 req, DNS SSRF check)"]

    Research --> Measure["3. Deterministic Measurement\nMuPDF WASM (sRGB DrawDevice, strokes, margins)\nZero-Dep ZIP/XML Office Parser\nHeadless Chrome CDP + :root CSS Token Walker\nOptional Firecrawl Scan & Apify Instagram Pixels"]

    Measure --> Label["4. Targeted Vision & Text Labeling\nPage Doc-Type · Logo Crop Pick (<=6 crops)\nVerbatim Brand-Guide Rules & Voice Quotes"]

    Label --> Analyze["5. Evidence Scoring & Conflict Resolution\nscore = D * sum(A * P * role_weight)\nCIEDE2000 Clustering (<2 merge, >=10 distinct)\nContext Scoping -> A/B Slides & Variants"]

    Analyze --> Enrich["6. Design Systems, Advisor & v2 Enrichment\n12 Doc Archetypes + Element Picker\nPure-Code Thin-Brand Advisor (T1-T9)\n2-Call Grounded Synthesis + OKLCH/CMYK Compilation"]

    Enrich --> Out["7. Multi-Format Export & Sync\nClickHouse (8 tables) + POST :8000/api/brand/sync\nmaster_brand.json (v1/v2) · DESIGN.md · Profile"]
```

### Key Mechanical Details

- **PDF Fidelity (`src/lib/measure.ts`):** Converts fills and strokes through MuPDF `DrawDevice` into sRGB so CMYK inks and named spot colors (for example `PANTONE 1505 C`, `DB Rot`) never collapse to white; parses vector strokes, page margins, prose-declared color notations, scanned-page pixel histograms, and 8×8 brightness hashes to deduplicate repetitive slides/pages.
- **Office XML (`src/lib/office.ts`):** Pure TypeScript reader using `node:zlib` with zip-bomb and XML-depth limits. Extracts `theme1.xml` color schemes, slide masters, layout font overrides, and DOCX styles up to 40 pages/slides.
- **Headless Chrome CDP (`src/lib/webpage.ts`, `src/lib/design-tokens.ts`):** Drives system or Playwright-cached Chromium directly over WebSocket CDP with DNS SSRF protection (`assertPublicHost`). Dismisses cookie overlays, inspects visible DOM computed styles, resolves `:root` CSS custom properties (`var()` chains), detects dark/light surfaces, and crops up to 6 header/home-link logo candidates.
- **Evidence Scoring (`src/lib/analyze.ts`):**
  $$\text{score}(c) = D \times \sum_{\text{rows}} \left(A \times P \times w_{\text{role}}\right)$$
  Normalized per source so multi-page files cannot outvote independent sources, where:
  - $D \in \{1.5 \text{ (declared in writing)}, 1.0 \text{ (observed)}\}$
  - $A \in \{0.9 \text{ (brand guide)}, 0.5 \text{ (website)}, 0.4 \text{ (document)}, 0.2 \text{ (social profile)}\}$
  - $P \in [0, 1]$ is area/text salience share
  - $w_{\text{role}} \in \{\text{heading}: 1.0,\ \text{fill}: 0.8,\ \text{body}: 0.6,\ \text{background}: 0.4,\ \text{divider}: 0.2\}$
- **Conflict, Parking & Context Scoping (`src/lib/context-question.ts`, `src/lib/variants.ts`):** Raises a question when two candidates each exceed 25% share, when a declared value loses to usage, or when a rival >= 10% lacks 3 independent sources backing the leader. Questions beyond `QUESTION_BUDGET` (default `10`) are parked cleanly. When rival options partition cleanly by `unit`, `audience`, `channel`, `locale`, or `doc_type`, selecting *"Both, on purpose"* writes a context-scoped `Variant` instead of discarding either token.
- **Thin-Brand Direction Advisor (`src/lib/advisor/`):** Triggers with zero LLM calls when no brand guide (`T1`) and no declared values (`T2`) exist alongside `>= 3` thinness signs (`T3–T9`), ranking 3 of 6 hand-authored directions by sector and company size and repairing palettes in OKLCH for WCAG compliance.
- **API Surface (`onboarding/src/app/api/`):** **21 route handlers** (**25 HTTP method+path endpoints**) serialized per session via `withSessionLock()` (`globalThis.__sessionLocks`) and guarded by `refuseForeign()` same-origin checks on privileged routes (`/api/health` POST, `/api/voice/token`).

---

## 6. Track 2 Internals: Brand Platform & Copilot (`platform/`)

**Stack:** Next.js `16.4.6`, React `19.3.1`, TypeScript, `@clickhouse/client`, `lucide-react` — semantic custom CSS (`Inter` + `JetBrains Mono`, Attio cool blue-grey aesthetic, cobalt `#266df0` accent, custom geometric Markedown SVG mark).

### Workspace State & Embedded Shell

- `RootLayout` SSR-loads brands via `loadBrands()` and mounts `DashboardShell` -> `<Workspace key={brand.brand_id}>`.
- The right workspace slot is strictly mutually exclusive (`editing ? FieldEditor : chatOpen ? Copilot : slim rail`), switching to an overlay drawer below `1100px`.
- When loaded in Track 3 (`?embed=1` or `window.self !== window.top`), an inline pre-paint script in `layout.tsx` sets `data-embedded="true"` before hydration to suppress the left sidebar immediately and replace it with the horizontal `EmbedNavBar` pill strip.

### Streaming Multimodal Copilot Architecture

```mermaid
sequenceDiagram
    actor User
    participant UI as Copilot UI (Copilot.tsx)
    participant API as POST /api/chat (NDJSON Stream)
    participant LLM as Gemini API (Up to 10 Tool Turns)
    participant Tools as 21 Brand Tools (brand-tools.ts)
    participant CH as ClickHouse / Fallback
    participant Eng as Agentic Engine (:8000)

    User->>UI: Send text + optional voice + <=4 images
    UI->>API: POST /api/chat (context scopes + attachments)
    API->>CH: Persist image refs (/generated/{brand}/ref-*.ext)
    loop Up to MAX_TOOL_STEPS = 10
        API->>LLM: Messages + inline images (<=6) + 21 tool schemas
        LLM-->>API: Function call(s) or final markdown
        API-->>UI: NDJSON event (tool_start)
        API->>Tools: Execute tool (read/mutate brand, check contrast, advise, generate)
        Tools->>CH: Persist edits / artifacts / activity
        Tools->>Eng: Optional /api/brand/sync, /api/advisor/advise, /api/workflows/runs
        API-->>UI: NDJSON event (tool_end + client patch action)
    end
    API->>CH: Save chat_messages + model_call telemetry
    API-->>UI: NDJSON event (done)
    UI->>UI: Replay client patches + render HTML/SVG & HITL WorkflowRunCards
```

- **21 Registered Tools (`src/lib/brand-tools.ts`):** Brand inspection (`get_brand_details`, `get_design_system`, `get_brand_evidence`, `get_artifact_details`, `check_color_contrast`), v2 Brand Identity Builder (`enrich_brand_pillar`, `upsert_persona`, `upsert_messaging_pillar`, `upsert_competitor`, `update_voice_profile`, `update_company_legal`, `update_visual_grammar`, `add_scoped_rule`, `update_brand_field`, `manage_brand_rule`), visual/artifact generation (`generate_brand_image`, `run_generation_pipeline`, `save_artifact`), strategic advisory (`get_brand_advice`), and UI navigation (`open_field_editor`, `navigate_page`).
- **Guided Brand Deepening Interview:** `buildGuidedInterviewQueue()` ranks pillars scoring `< 85%` (lowest first), showing progress indicators and quick-answer chips directly inside the Copilot drawer.
- **Native Brand Knowledge Graph Page (`/brand-graph`, `BrandGraphPage.tsx`):** Brings the full 6-layer swimlane graph, 4 lenses (`Lineage`, `Conflicts & Drift`, `What-If Blast Radius`, `Surface Map`), What-If hex simulator, External Surface Drift Crawler, and Local SQLite FTS5 memory inspector directly into Platform via `/api/engine/api/brand/graph*` and `/api/engine/api/brand/memory/*`. Automatically calls `POST /api/engine/api/brand/sync` if a brand returns `404`, integrates with `Overview`, `MemoryPage`, `Sidebar`, 14-group `GlobalSearch`, and hands selected nodes or whole-graph diagnostics straight to `Copilot`.
- **Docker-Aware Engine Resolution (`src/lib/engine-url.ts`, `ArtifactViewer.tsx`):** Centralizes SSRF-safe engine origin validation (`ALLOWED_ENGINE_HOSTNAMES`: `127.0.0.1`, `localhost`, `presentation`, `host.docker.internal`) across `/api/engine/[...path]`, `/api/brand`, `brand-tools.ts`, and `ArtifactViewer.tsx` asset URL rewriting.
- **Bundle Export/Import (`src/lib/brand-bundle.ts`):** Compiles injection-safe `:root` CSS variables (blocking `;`, `}`, `url(`, `@import`, `javascript:`), fetches live `DESIGN.md` from `:8000` with an offline deterministic compiler fallback, and validates v1/v2 JSON imports (<= 2 MB) while recursively stripping `__proto__`, `constructor`, and `prototype`.
- **Hybrid Auto-Seeding & Circuit-Breaker (`src/lib/db.ts`, `src/lib/seed.ts`):** Discovers brands from both `onboarding/local-examples/` and `presentation/data/` (merging overlapping brands like `telli` so richer v2 fields pair with onboarding's design systems and source PDFs). If ClickHouse is unreachable, `withClickHouseFallback()` enters a 10-second offline circuit-breaker backed by local fixtures and `globalThis.__markedownLocalStore`.
- **API Surface (`platform/src/app/api/`):** **12 route handlers** covering `/api/brand`, `/api/chat`, `/api/artifacts`, `/api/assets/generate`, `/api/assets/file/[brand]/[file]` (rewritten from `/generated/:brand/:file`), `/api/design-systems`, `/api/sources`, `/api/file`, `/api/health`, `/api/voice/token`, `/api/voice/transcribe`, and `/api/engine/[...path]`.

---

## 7. Track 3 Internals: Agentic Engine & Unified Studio (`presentation/`)

**Stack:** Python `>=3.11`, FastAPI, LangGraph, Pydantic v2, `google-genai`, `httpx`, Pillow, `defusedxml`, SQLite WAL/FTS5, and a zero-build vanilla HTML/CSS/JS Unified SPA (`src/ui/` + 6 modular controllers under `src/ui/modules/`).

### 7.1 Unified 10-Node Workflow Engine (`src/workflows/engine.py`)

All 8 product pipelines execute through one stateful LangGraph `StateGraph` (with an automatic `_CompiledFallbackWorkflowGraph` if `langgraph` is unavailable):

```mermaid
flowchart TD
    Start(["START"]) --> Load["1. load_context\nLoad BrandMaster · Compile DESIGN.md\nQuery Graph-RAG / Qontext · Sync Run Store"]
    Load -->|"New run"| Plan["2. plan_artifact\nAdapter plans structure & base template"]
    Load -->|"HITL resume"| Resume["3. resume_from\nApply approve / revise / edit_plan\nswap_base_image / reject + save rule"]

    Plan -->|"staged_checkpoints"| HumanPlan["4. human_plan_gate\nPause for plan approval"]
    Plan -->|"autonomous / final_approval"| Draft["5. generate_draft\nAdapter invokes generator / renderer"]
    Resume -->|"revise / edit_plan / swap"| Draft
    Resume -->|"approve"| Finalize
    Resume -->|"reject"| EndNode(["END"])
    HumanPlan --> EndNode

    Draft --> DetGate["6. deterministic_gate\nDESIGN.md · 4-Gate Firewall · Sebastian Rules\nCommercial Math · Pillow Pixel Audit"]
    DetGate --> VisionGate["7. multimodal_and_appeal_gate\nVision Critic (gemini-4-neon)\nFigmaEval 22-Rubric · Market Appeal Critic"]
    VisionGate --> Decision["8. gemini_decision_gate\ngemini-4-carbon + 3 Non-Overridable Guardrails"]

    Decision -->|"AUTO_REVISE\n(within max_revisions)"| Repair["9. targeted_repair\nLocalized defect repair"]
    Repair --> DetGate

    Decision -->|"ESCALATE_TO_HUMAN\nor final_approval"| HumanReview["10a. human_review_gate\nPause for HITL approval"]
    HumanReview --> EndNode

    Decision -->|"APPROVE"| Finalize["10b. finalize_and_learn\nPersist artifacts · ClickHouse sync\nWrite Graph-RAG / Qontext episode"]
    Finalize --> EndNode
```

### 7.2 Presentation Specialist LangGraph DAG (`src/agents/graph.py`)

When the `presentation` adapter runs (or via `POST /api/generate/presentation` and CLI `python -m src.agents.graph`), a dedicated **10-node Presentation DAG** builds 16:9 brand-locked decks across **12 slide archetypes** (7 core + 5 editorial-modern):

```mermaid
flowchart LR
    S(["START"]) --> N1["1. load_brand_context"]
    N1 --> N2["2. build_brand_design_tools"]
    N2 --> N3["3. narrative_planner\n(gemini-4-argon)"]
    N3 --> N4["4. slide_designer\n(gemini-3.1-flash)"]
    N4 --> N5["5. visual_editor\n(Nano Banana / SVG)"]
    N5 --> N6["6. brand_critic\n(DESIGN.md + WCAG + ΔE00)"]
    N6 --> N7["7. vision_and_decision\n(Vision + FigmaEval + Carbon)"]

    N7 -->|"1-2 failing slides"| N8["8. targeted_slide_repair"]
    N8 --> N5
    N7 -->|"Broad revision\n(< max_revisions)"| N4
    N7 -->|"Approved"| N9["9. render_artifacts\n(HTML5 + JSON AST)"]
    N9 --> N10["10. sync_memory_to_qontext"]
    N10 --> E(["END"])
```

### 7.3 The 8 Pipeline Adapters & Verified Export Formats

| Pipeline ID | Adapter (`src/workflows/adapters/`) | Generator / Renderer | Key Pipeline Checks | Actual Output Files |
| :--- | :--- | :--- | :--- | :--- |
| `presentation` | `presentation_adapter.py` | `src/agents/graph.py`, `src/renderers/html_deck.py` | 16:9 `--slide-*` layout lock, Vision QA, FigmaEval, single-slide regen | Standalone 16:9 `.html` (`@media print` CSS), `.json` AST, `.png`/`.svg` visuals |
| `business_document` | `document_adapter.py` | `src/renderers/document_templates.py` (13 doc types, 6 layouts) | DIN 5008 grid, commercial subtotal/VAT/total math integrity, Firewall | Print-ready A4 `.html` (560px `.html` for email signatures), `.json` |
| `sales_collateral` | `collateral_adapter.py` | `src/generators/omnichannel_artifacts.py` | Single-page A4 fit, acronym-safe copy, CTA validation, Market Appeal | Print-ready A4 `.html` (`one_pager`, `battlecard`, `case_study`), `.json` |
| `landing_page` | `landing_page_adapter.py` | `src/generators/omnichannel_artifacts.py` + `device-laptop-desk` base | Responsive framing, hero compositing QA, WCAG contrast | Responsive `.html`, composited `.png` hero |
| `merch_pack` | `merch_adapter.py` | `src/generators/merch_studio.py` + `src/assets/base_catalog.py` (12 studio PNGs) | 3-way base/logo/composite Vision QA, Hex/CMYK/Pantone specs, single-item refinement | Print-CSS `.html` lookbook, composited `.png`/`.svg` mockups, `.json` |
| `brand_svg` | `svg_adapter.py` | `src/generators/svg_studio.py` (6 SVG categories) | `defusedxml` parse, XSS strip, text-fit geometry, Pillow PNG Vision QA | Sanitized `.svg` (+ raster `.png` QA snapshot) |
| `visual_asset` | `visual_adapter.py` | `src/multimodal/nano_banana.py` | Pixel audit, color harmonization, logo composite, micro-edits | `.png` / `.jpg` / `.webp` |
| `motion_reel` | `motion_adapter.py` | `src/multimodal/motion_and_voice.py` | Veo 3 / Genie 4 prompt compliance, offline 60fps SMIL animation verify | Veo 3 `.mp4` or offline 60fps SMIL `.svg` + `.html` player |

### 7.4 Tiered Gemini Decision Router (`src/workflows/decision_model.py`)

`run_gemini_decision_gate()` merges all evaluation signals into a weighted composite score and emits `APPROVE`, `AUTO_REVISE`, `ESCALATE_TO_HUMAN`, or `REJECT`:

- **Composite Formula:** If `figma_eval_g0_passed is False`, score is immediately **`0`**. Otherwise computes weighted average across available scores: `deterministic (0.50)`, `vision (0.30)`, `market_appeal (0.20)`, `figma_eval (0.20)`; applies hard caps (`<= 62` on firewall/math/pixel failure; `<= 72` on `DESIGN.md`/Sebastian-rule/vision failure) and subtracts `min(30, blocking_count * 10)`.
- **3 Non-Overridable Guardrails (applied after Gemini responds):**
  1. Presence of any hard blocker **forbids `APPROVE`** (forces `AUTO_REVISE` or `ESCALATE_TO_HUMAN`).
  2. Exhausting `revision_count >= max_revisions` **forbids `AUTO_REVISE`** (forces escalation or rejection).
  3. Model confidence below `escalation_confidence_threshold` (default `0.78`) **forces `ESCALATE_TO_HUMAN`**.

### 7.5 Design Intelligence & Verification Modules (`src/design_tools/`)

- **DB UX Adaptive Theme Engine (`adaptive_theme.py`, `color_math.py`):** Computes 15-step HSLuv luminance ramps (`0..14`) across 7 color families, 40+ light/dark speaking tokens, APCA `Lc` + WCAG 2.2 contrast diagnostics, CIEDE2000 `avoid`-list exclusion, and 3 density tonalities (`functional`, `regular`, `expressive`), exporting CSS, Style Dictionary JSON, and W3C DTCG 2025.10 JSON.
- **DesignSpecs v0.4 Validator (`designspecs_validator.py`):** Detects Tailwind, Bootstrap, Material 3, and iOS framework-default leaks (while respecting owner-confirmed provenance), validates OKLCH role plausibility, audits `@google/design.md@0.4.0` compliance, and compiles `DESIGN.v04.md`.
- **FigmaEval 22-Criterion Evaluator (`figma_eval.py`):** Implements the non-overridable `G0` prerequisite render gate plus 22 criteria across 6 dimensions (`A1–A4`, `B1–B5`, `G1–G2`, `D1–D4`, `E1–E2`, `F1–F5`; 53-point scale), detects top-5 empirical failure modes, and produces `TargetedRepairDirective` objects for the repair loop.
- **4-Gate Compliance Firewall & 5-Pillar Audit (`brand_audit.py`):** Evaluates `color_ciede2000` (`ΔE00 <= 2.0`), `typography_spec`, `voice_and_copy`, and `wcag_contrast`, signing a **SHA-256 `ComplianceCertificate`**; runs a 5-pillar completeness audit with 1-click patch application and closed-loop feedback persistence.
- **6-Lens Brand Advice Agent (`src/agents/advisor/brand_advisor.py`):** Weighted rubric (`audience_fit 0.20`, `color_consistency 0.22`, `typography_hierarchy 0.16`, `voice_differentiation 0.16`, `cross_source_drift 0.14`, `strategic_completeness 0.12`) emitting executable `ProposedBrandPatch` objects plus grounded multi-turn Strategy Chat.
- **10-File Brand Design Kit Compiler (`kit_builder.py`):** Emits a complete portable kit under `outputs/brand_kits/<brand_id>/`: `DESIGN.md`, `DESIGN.v04.md`, `brand-tokens.css`, `adaptive-theme.css`, `adaptive-theme.json`, `tailwind.brand.config.js`, `design-tokens.w3c.json`, `sebastian-tokens.json`, `wcag-audit.json`, and `component-library.html`.

### 7.6 Brand Knowledge Graph & Surface Drift Crawler (`brand_graph.py`, `surface_assessor.py`)

```mermaid
flowchart LR
    L1["Layer 1: source\nPDFs · Web · Crawled Pages"]
    -->|"evidences / drifts_from"| L2["Layer 2: unit_variant\nBusiness Units · Locales"]
    L2 -->|"inherits_overrides"| L3["Layer 3: token\nColors · Fonts · Radii · Rogues"]
    L3 <-->|"contrast_pair / contradicts"| L3
    L4["Layer 4: rule\n4-Scope & Avoid Guardrails"] -->|"constrains / forbids"| L3
    L3 -->|"governs"| L5["Layer 5: design_system\nPer-Doc Specs"]
    L5 -->|"governs"| L6["Layer 6: artifact\nDecks · Docs · SVGs · Merch"]
```

- **5 Diagnostic Lenses:** `all`, `lineage` (evidence chain tracing), `conflicts` (contradictions & avoid violations), `blast_radius` (fragile unconfirmed high-fan-out hubs), and `surface_map` (external web drift overlay).
- **What-If Patch Simulator (`POST /api/brand/graph/simulate-patch`):** Computes affected tokens, design systems, and artifacts without mutating state, predicting WCAG contrast flips and suggesting accessible replacement hexes.
- **External Surface Drift Crawler (`POST /api/brand/graph/assess-surfaces`):** SSRF-hardened crawler (`validate_public_http_url` blocks loopback, private, link-local, and cloud-metadata IPs) scrapes a domain + sub-pages (`pricing`, `docs`, `careers`), identifies rogue hexes against active brand DNA, clusters surfaces into `on_brand` / `minor_drift` / `off_brand_outlier`, and merges them into the graph.

### 7.7 FastAPI Router Map & Zero-Build SPA Modules

| Router (`presentation/src/api/`) | Routes | Responsibility |
| :--- | :--- | :--- |
| `server.py` | 15 | SPA root (`/`), health, brand sync, `DESIGN.md`, adaptive theme, FigmaEval, lint, onboarding import, 10-file kit, consistency check, SSE presentation generation, slide regen, visual edit |
| `workflows_router.py` | 7 | Unified workflow runs (JSON + live SSE + replay SSE), HITL `/respond`, base template catalog & multipart/base64 upload |
| `workspace_router.py` | 6 | 3-track live status probes (splitting internal vs browser-reachable `PUBLIC_*_URL` origins), brand discovery/selection (`SEED_EXAMPLES_DIR`-aware), onboarding sync, 8-category artifact catalog, Qontext status |
| `advisor_router.py` | 3 | 6-lens Brand Advisor audit, multi-turn Strategy Chat, 1-click patch apply |
| `graph_router.py` | 8 | Brand Knowledge Graph views, 1–2 hop neighborhoods, What-If patch simulation, surface drift crawl, SQLite FTS5 memory ingest/retrieve/episodes/stats |
| `holistic_router.py` | 8 | 5-pillar audit + patch apply, 4-gate Firewall, closed-loop feedback signal, Market Appeal Critic, collateral/landing/lookbook direct routes |
| `phase2_router.py` | 16 | Gemini suite catalog, Nano Banana Editions (harmonize/composite/micro-edit), Vision Critic, sub-300ms inline copy, Veo 3/Genie 4 motion, Live Voice turn, Skills, Sebastian tokens/rules, direct doc/SVG/merch routes |

The Unified SPA (`src/ui/index.html`, `styles.css`, `app.js`) uses icon-led sidebar navigation (`Command Hub`, `Onboard Brand`, `Brand Platform`, `Creation Studio`, `Artifacts Gallery`, `Governance & Memory`, `Brand Graph`) and is split into **6 zero-build ES-IIFE modules** under `src/ui/modules/`: `api_utils.js`, `command_palette.js` (`⌘K` fuzzy jump across views, brands, a dedicated `Brand Graph & Memory` group, 8 pipelines, governance, and recent artifacts), `advisor_ui.js`, `gallery_view.js`, `studio_workflows.js` (SSE + disconnect recovery polling + diff slider + HITL), and `brand_graph_ui.js` (layered SVG/DOM explorer + What-If simulator + Surface Crawler + Memory query tab).

---

## 8. AI Model Routing & Multimodal Suite

Every AI integration sends `GEMINI_API_KEY` exclusively via the `x-goog-api-key` HTTP header (never query parameters) and chains ordered fallbacks before degrading cleanly to deterministic offline logic:

| Subsystem | Role / Capability | Default Model ID (Code-Verified) | Fallback Chain / Offline Mode |
| :--- | :--- | :--- | :--- |
| **Onboarding (`:3100`)** | Reasoning & Synthesis (Gemini) | `gemini-4-neon` | `gemini-4-hydrogen -> gemini-3.8-flash -> gemini-3.6-flash -> gemini-2.5-flash -> gemini-2.0-flash` -> deterministic fallback |
| **Onboarding (`:3100`)** | Fast & Vision Labeling (Gemini) | `gemini-4-hydrogen` | Same Gemini alias chain -> deterministic fallback |
| **Onboarding (`:3100`)** | Local Ollama / DGX Spark | Reason `qwen3.8:27b` · Fast `qwen3.5:9b` · Vision `gemma4:12b` | Vision fallback `qwen3-vl:8b` (with assistant `"<think>\n\n</think>\n\n"` prefill fix) |
| **Platform (`:3200`)** | Copilot Chat & 21 Tools | `gemini-4-neon` (`GEMINI_CHAT_MODEL`) | `gemini-4-hydrogen -> gemini-3.8-flash` |
| **Platform (`:3200`)** | Voice / Fast Chat & Audio Transcribe | `gemini-4-hydrogen` (`GEMINI_FAST_MODEL` / `GEMINI_AUDIO_MODEL`) | `gemini-3.8-flash -> gemini-4-neon` (`thinkingBudget: 0` on flash/hydrogen) |
| **Platform (`:3200`)** | Asset Studio (Nano Banana) | `gemini-3-pro-image` (`GEMINI_IMAGE_MODEL`) | `gemini-3.1-flash-image` (up to 4 reference images) |
| **Presentation (`:8000`)** | Narrative Planner | `gemini-4-argon` (`GEMINI_PLANNER_MODEL`) | `gemini-4-neon -> gemini-3.1-pro-preview -> gemini-2.5-pro` -> deterministic planner |
| **Presentation (`:8000`)** | Slide Designer & Brand Critic | `gemini-3.1-flash` (`GEMINI_DESIGNER_MODEL`) | `gemini-4-hydrogen -> gemini-3-flash-preview -> gemini-2.5-flash` -> deterministic layout |
| **Presentation (`:8000`)** | Decision Router, Advisor & Market Appeal | `gemini-4-carbon` (`GEMINI_CARBON_MODEL`) | `gemini-4-neon` -> deterministic rubric fallback |
| **Presentation (`:8000`)** | Vision Critic, SVG Studio & FigmaEval VLM | `gemini-4-neon` (`GEMINI_NEON_MODEL`) | Pillow pixel audit + deterministic FigmaEval |
| **Presentation (`:8000`)** | Sub-300ms Inline Copy Tweaks | `gemini-3.5-flash-lite` (`GEMINI_35_LITE_MODEL`) | `gemini-3.1-flash-lite -> gemini-2.5-flash-lite` -> deterministic rewriter |
| **Presentation (`:8000`)** | Nano Banana Visuals & Merch | `gemini-3.1-flash-image` / `gemini-3-pro-image` / `gemini-nano-banana-2.1` | Branded SVG + Pillow studio compositor |
| **Presentation (`:8000`)** | Motion Reels & Live Voice | `veo-3.0-generate-001` / `genie-4` / `gemini-omni-1.2-flash` | 60fps SMIL SVG + HTML5 player / synthesized WAV chime |
| **Voice (`:3100` & `:3200`)** | Realtime Speech ASR & TTS | Gradium WS (`voice_id: Bla6SbVMczYnOhfK`) | Browser Web Speech API / `MediaRecorder` + Gemini `/api/voice/transcribe` |

---

## 9. Persistence, Memory & Offline Degradation

```mermaid
flowchart TB
    subgraph Tier1 ["Tier 1 · Shared ClickHouse Data Plane (:8123 · 10 Tables)"]
        CH1["brands · design_systems · design_md · sources"]
        CH2["artifacts · workflow_runs · onboarding_sessions"]
        CH3["chat_messages · events · files (ZSTD Base64)"]
    end

    subgraph Tier2 ["Tier 2 · Local Engine SQLite & Artifacts"]
        GraphDB["data/qontext_memory/brand_graph.sqlite\nSQLite WAL + FTS5 BM25 (5 Tables)"]
        RunDB["outputs/pipeline_runs/runs.db + {run_id}.json\nDurable LangGraph Workflow Runs & Events"]
        LocalMD["data/qontext_memory/{brand_id}/*.md\n5 Canonical Brand Docs + Artifact History"]
    end

    subgraph Tier3 ["Tier 3 · Remote Brand Memory (Optional)"]
        QCloud["Qontext Cloud API\n(Enabled when QONTEXT_API_KEY is set)"]
    end

    Tier1 <-->|"HTTP Param Queries\n+ Offline Circuit-Breakers"| Tier2
    Tier2 -.->|"Write-Always Local\n+ Optional Cloud Push"| Tier3
```

### ClickHouse 10-Table Ownership Matrix (`db/init/01_schema.sql`)

| Table | Engine | `onboarding/` | `platform/` | `presentation/` | Purpose |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `brands` | `ReplacingMergeTree(updated_ms)` | R/W | R/W | R/W | Canonical `master_brand.json` + onboarding `brand-file.json` |
| `design_systems` | `ReplacingMergeTree(updated_ms)` | R/W | R (W on seed) | R | `_index` + per-document design system JSONs |
| `design_md` | `ReplacingMergeTree(updated_ms)` | W | — | R/W | Brand-level (`_brand`) and per-document `DESIGN.md` |
| `sources` | `ReplacingMergeTree(updated_ms)` | W | R (W on seed) | R | Extracted PDF, Office, web, and social source previews |
| `artifacts` | `ReplacingMergeTree(updated_ms)` | — | R/W/Delete | R/W | Generated decks, docs, collateral, merch, SVGs, visuals, and critic scores |
| `chat_messages` | `MergeTree()` | W | R/W/Delete | — | Onboarding (`onboarding`) and Copilot (`copilot`) transcripts |
| `events` | `MergeTree()` | W | R/W | W | Activity feed, brand revisions, and LLM `model_call` telemetry |
| `onboarding_sessions` | `ReplacingMergeTree(updated_ms)` | R/W | DDL only | — | Full serialized Track 1 session state |
| `files` | `ReplacingMergeTree(updated_ms)` | R/W | R/W | — | ZSTD Base64 binaries (`upload`, `source`, `generated`, `setting`, `brand-import`, `social-import`) |
| `workflow_runs` | `ReplacingMergeTree(updated_ms)` | — | R (via proxy) | R/W | Durable 8-pipeline workflow runs, composite scores, and HITL state |

### Memory Retrieval Fallback Chain (`presentation/src/context/qontext_client.py`)

Every write persists 5 canonical Markdown files (`DESIGN.md`, `brand-graph.md`, `brand-identity.md`, `visual-tokens.md`, `voice-guidelines.md`) + `artifact-history.md` locally **and** ingests nodes, edges, documents, and temporal episodes into `LocalGraphMemory` (SQLite WAL + FTS5 BM25: `kg_nodes`, `kg_edges`, `kg_documents`, `kg_episodes`, `kg_fts`). Reads follow a strict 3-step fallback chain:

1. **Qontext Cloud** (when `QONTEXT_API_KEY` is configured)
2. **Local SQLite FTS5 BM25 + 1–2 Hop Graph-RAG** (`LocalGraphMemory.retrieve`)
3. **Local Markdown keyword scan**

### Graceful Degradation Summary

| Unavailable Dependency | Runtime Behavior |
| :--- | :--- |
| **ClickHouse offline** | `onboarding/` uses `globalThis` in-memory store (`ONBOARDING_MEMORY_FALLBACK=1`); `platform/` triggers a 10s circuit-breaker serving local fixtures + in-memory maps; `presentation/` falls back seamlessly to local files + SQLite WAL. |
| **Gemini API key absent / offline** | `onboarding/` runs deterministic extraction, pure-code Thin Advisor, and offline enrichment fallback (or switches to local Ollama/Spark); `presentation/` runs deterministic planners, templates, Pillow/SVG compositors, and local rubrics. |
| **Track 3 (`:8000`) offline** | `platform/` `/api/engine/[...path]` returns `503 { offline: true }`; `/brand-graph` shows a non-blocking offline retry banner, while `BrandAdvisorPanel` and `BrandBundleModal` fall back automatically to local deterministic audit and offline `DESIGN.md` compilation. |
| **Gradium / Tavily / Firecrawl / Apify** | Voice falls back to Web Speech / Gemini transcribe; Tavily falls back to keyless or user text; Firecrawl and Apify fall back to local mock fixtures. |

---

## 10. Security & Hardening Model

Security controls are centralized in `presentation/src/security.py`, `platform/src/lib/engine-url.ts`, `platform/src/lib/brand-bundle.ts`, `platform/src/app/api/engine/[...path]/route.ts`, `onboarding/src/lib/http.ts`, and `onboarding/src/lib/sameOrigin.ts`, and regression-tested by `presentation/tests/test_security_aikido.py` (14 tests) and Platform/Onboarding test suites:

- **Path Traversal Prevention (CWE-22):** Strict slug validation (`validate_safe_slug`), contained path resolution (`resolve_contained_path`, `resolve_safe_brand_path`, supporting `SEED_EXAMPLES_DIR`), dotfile/secret component blocking (`.env`, `.git`, `.ssh`, `.aws`, `.gnupg`), and brand-scoped isolation on `/api/assets/file/[brand]/[file]` and `/api/file`.
- **SSRF Protection (CWE-918):**
  - `onboarding/` (`assertPublicHost`) and `presentation/` Surface Drift Crawler (`validate_public_http_url`) resolve DNS and block loopback, RFC1918 private, link-local, reserved, and cloud metadata IPs (`169.254.169.254`, `metadata.google.internal`, `100.100.100.200`).
  - `platform/` `/api/engine/[...path]` validates origins through `platform/src/lib/engine-url.ts` (credential-free `http://` only on `localhost`, `127.0.0.1`, `presentation`, or `host.docker.internal`), enforces an explicit 11-prefix allowlist, and restricts colon-containing segments exclusively to `api/brand/graph/neighborhood/*` (still blocking `://`, traversal, and null bytes).
  - `presentation/` validates cross-track service probes and CORS against explicit local and Docker origin allowlists (`localhost`/`127.0.0.1` ports `3100`/`3200`/`4310`/`4320`/`8000`, `onboarding:3100`, `platform:3200`, plus `ONBOARDING_ALLOWED_ORIGINS` / `PLATFORM_ALLOWED_ORIGINS`).
- **XXE Prevention (CWE-611):** All SVG XML parsing uses `defusedxml` (rejecting `<!DOCTYPE` and `<!ENTITY`); tests assert zero stdlib `xml.etree.ElementTree` imports across `presentation/src/`. Office XML parsing in `onboarding/` enforces zip-bomb and XML-depth limits.
- **XSS, SVG & CSS Injection Defense (CWE-79):** `sanitize_svg_security` strips `<script>`, `<foreignObject>`, inline `on*` handlers, and `javascript:`/`vbscript:`/`data:text/html` URIs; Copilot HTML previews render inside sandboxed `<iframe srcDoc sandbox="allow-same-origin">`; `compileBrandCssVariables` neutralizes CSS breakout tokens.
- **Prototype Pollution & SQLi Defense:** `parseAndValidateBrandImport` and `PATCH /api/brand` recursively strip `__proto__`, `constructor`, and `prototype`; `clickhouse_store.py` uses parameterized `{name:Type}` queries and strict table allowlists.
- **HTTP Headers, Uploads & Secrets:** FastAPI injects `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Resource-Policy`, and `Cache-Control: no-store` on `/api/*`. Uploaded images are magic-byte validated (PNG/JPEG/WEBP, 10 MB cap) with Pillow EXIF stripping. `GEMINI_API_KEY` is passed strictly via HTTP headers, and `GRADIUM_API_KEY` stays server-side via single-use token minting protected by same-origin checks.

---

## 11. Empirical Research Traceability (`research/`)

| Study | Key Finding | Production Module Informed |
| :--- | :--- | :--- |
| **`research/design-md-leverage/`** (36,906 files) | 66.1% contradict tokens in prose; 48.7% carry unfixed lint warnings; 81.4% of multi-file brands disagree on primary color. | `onboarding/src/lib/design-md.ts` (strict-truth export), `presentation/src/design_tools/designspecs_validator.py`. |
| **`research/sector-design-md/`** (701 companies) | Only 3 of 21 sectors have `strong` (`>=50`) file coverage; others are `thin` or `anecdotal`. | `onboarding/data/sector-design-patterns.json`, `onboarding/src/lib/sector-design.ts` (defaults gated to `strong` only). |
| **`research/spark/` Reports `01`–`02`** (23 PDFs + 3 Office) | Raw MuPDF fills misread CMYK/spot inks (up to 99.3% area error); strokes carry accents when fills are absent; Office fonts live in layout overrides. | `onboarding/src/lib/measure.ts` (`DrawDevice` sRGB + `strokePath`), `onboarding/src/lib/office.ts`, `onboarding/src/lib/logo.ts`. |
| **`research/spark/03-spark-models.md`** (~290 Spark Ollama calls) | `qwen3-vl` ignores `think:false`; assistant prefill cuts latency 4×; `gemma4:12b` hits 98% on 720px region labeling. | `onboarding/src/lib/spark.ts` (`NEEDS_EMPTY_THINK` prefill), `onboarding/src/lib/guide-rules.ts` (`MIN_CUES = 2`). |
| **`research/spark/` Reports `04`–`05`** (DesignSpecs Census & H1–H7) | 11.1% of own-project primaries are stock framework hex defaults; 23.6% of authored primaries are neutral; OKLCH derivation rules hold empirically. | `presentation/src/design_tools/designspecs_validator.py`, `color_math.py`, `adaptive_theme.py`. |
| **`research/spark/` Reports `07`–`08`** (`master_brand.v2` & Discovery) | Validated Draft 2020-12 DTCG v2 schema (15/15 negative mutations rejected); soft-404 random-path control catches 2/5 sites; click confirms yield ~2.5× higher info gain than noisy voice. | `onboarding/src/lib/master-brand-v2.ts`, `onboarding/src/lib/discover.ts`, `onboarding/src/components/proof.tsx`. |

---

## 12. Verification & Quality Gates

The unified verification script [`scripts/verify_unified.sh`](./scripts/verify_unified.sh) enforces offline build, lint, contract, and security integrity across all three tracks:

1. **Track 3 (`presentation/`):** `ruff check` (`E,F,W,I`), **14 pytest suites (146 test functions)** including Aikido SAST security, Brand Knowledge Graph, ClickHouse parity, FigmaEval/DB UX/DesignSpecs, Artifact Geometry Lock, and all 8 workflow pipelines — plus `DESIGN.md` compile & lint verification across 4 brand fixtures.
2. **Track 1 (`onboarding/`):** `tsc --noEmit`, **51 offline Node test files** (network calls strictly blocked by `tests/setup.mjs`), Sharma-Wu-Dalal (2005) CIEDE2000 reference check (`check:color`), and Next.js production build.
3. **Track 2 (`platform/`):** `tsc --noEmit`, **2 offline Node test suites (17 tests)** covering image security, SSRF URL sanitization, bundle export/import, guided interviews, artifact filters, and 4-scope rules, plus Next.js production build.
