# Markedown — Agentic Branding & Marketing Design Platform

> **Team:**  
> - **Lucas:** Agentic Generation Engine, Shared Memory (`LangGraph` + `Qontext`) & Gemini Multimodal Suite  
> - **Sebastian:** Onboarding & Brand Extraction Pipeline (`URL -> master_brand.json`)  
> - **Ivan:** Interactive Web Dashboard, Live Artifact Canvas & Brand Controls

**Markedown** is an agentic branding and marketing design platform built with **LangGraph**, **Qontext**, and the **Next-Gen Google Gemini Model Suite** (**Gemini 4 Argon**, **Gemini 3.1 Flash**, and **Nano Banana 2 / Pro**). It ingests a company's website, extracts a canonical brand identity (`master_brand.json` + Qontext knowledge repository), and powers a fleet of context-aware agents that generate, visually edit, refine, and advise on brand-consistent artifacts—starting with **on-brand slide presentations** in the MVP and scaling to interactive web dashboards, merchandise, web templates, and document systems.

---

## High-Level Architecture

```mermaid
flowchart LR
    subgraph Onboarding ["1. Onboarding (Sebastian)"]
        URL["Website URL"] --> Scraper["Brand Extractor"]
        Scraper --> MasterJSON["master_brand.json"]
    end

    subgraph Memory ["2. Shared Context & Memory"]
        MasterJSON <--> Qontext[("Qontext\nContext Layer / MCP")]
        Qontext <--> BrandState["LangGraph Shared State"]
    end

    subgraph AgenticCore ["3. Agentic Generation Engine (Lucas - MVP)"]
        BrandState --> Planner["Outline & Narrative Agent\n(Gemini 4 Argon)"]
        Planner --> Designer["Slide Design & Layout Agent\n(Gemini 3.1 Flash)"]
        Designer --> NanoBanana["Visual Asset & Product Editor\n(Nano Banana 2 / Pro)"]
        NanoBanana --> Critic["Multimodal Brand Critic\n(Gemini 3.1 Flash Vision)"]
        Critic -->|Refinement Loop| Designer
        Critic -->|Approved| Renderer["Artifact Renderer\n(Reveal.js / Marp / PPTX / JSON)"]
    end

    subgraph Platform ["4. Interactive Dashboard & Multi-Product (Ivan)"]
        Renderer --> Dashboard["Interactive Artifact Canvas"]
        Dashboard -->|User Edits & Tweaks| Qontext
        Dashboard -->|Visual Micro-Edits| NanoBanana
        BrandState --> Advisor["Brand Strategy Advisor Agent\n(Gemini 4 Argon)"]
        BrandState --> MultiOut["Merch · Web Design · Docs"]
    end
```

---

## Team Split & Integration Boundaries

| Area | Owner | Responsibilities | Key Handoff / Contract |
| :--- | :--- | :--- | :--- |
| **Onboarding & Brand Extraction** | **Sebastian** | Scrape target URL, extract colors, typography, logos, tone of voice, value propositions, and imagery into the local master JSON. | Produces `data/master_brand.json` matching the agreed JSON Schema. |
| **Agentic Generation & Memory** | **Lucas** | Sync `master_brand.json` with **Qontext**; build the **LangGraph** + **Gemini** presentation generator workflow, Nano Banana 2 visual asset editor, Brand Critic loop, and Brand Advisor agent. | Consumes `master_brand.json` + user prompt; outputs structured slide deck JSON + rendered HTML/PPTX/Markdown deck & edited visual assets. |
| **Interactive Dashboard & Platform UI** | **Ivan** | Render generated artifacts in an interactive canvas; allow live tweaking of brand tokens, slide components, and natural-language image/product edits. | Sends patch updates back to `master_brand.json` / Qontext so subsequent generations stay consistent. |

---

## Gemini Model Suite Architecture (Core + Optional Editions)

We use a single **Google Gemini API Key** (`GEMINI_API_KEY`) via `google-genai` and `langchain-google-genai`, routing each task in the LangGraph workflow to the latest-generation Gemini model best suited for reasoning efficiency, latency, or multimodal image editing:

### Core MVP Models
| Model | Role in Markedown | Why It Fits |
| :--- | :--- | :--- |
| **Gemini 4 Argon** (`gemini-4-argon`) | **Narrative Planner & Brand Advisor** | Frontier agentic reasoning over `master_brand.json` + Qontext memory to structure persuasive pitch decks, audit brand positioning, and resolve complex multi-slide consistency constraints with high token efficiency. |
| **Gemini 3.1 Flash** (`gemini-3.1-flash`) | **Fast Slide Designer & Multimodal Critic** | High-speed structured JSON output (`SlideDeck` AST) and vision-based inspection of rendered slide screenshots to verify color contrast, text density, and brand alignment. |
| **Gemini 3.1 Flash-Lite** (`gemini-3.1-flash-lite`) | **Real-Time Micro-Copy & Dashboard Autocomplete** | Sub-second latency for Ivan's interactive dashboard when users click *"Make headline punchier"*, *"Shorten bullets"*, or translate slide copy on the fly. |

### Optional & Multi-Modal Editions (Visuals, Merch & Interactive Polish)
| Gemini Capability | Codename / Model ID | Use Cases in Markedown |
| :--- | :--- | :--- |
| **Nano Banana 2 & Pro** (Gemini Native Image Editing & Generation) | `gemini-3.1-flash-image` (Nano Banana 2) / `gemini-3-pro-image` (Nano Banana Pro) | **1. Minor Product & Asset Edits:** Take a scraped product photo or slide graphic and make conversational micro-edits (*"Remove background, place product on a `#0F172A` slate pedestal, add subtle `#F59E0B` rim lighting"*).<br>**2. On-Brand Slide Visuals:** Generate cohesive illustrations or restyle existing hero images to match the brand's exact hex palette while preserving subject consistency.<br>**3. Instant Merch & Swag Mockups:** Composite the brand's extracted logo and tagline onto t-shirts, tote bags, coffee mugs, and event booths with realistic fabric/lighting physics and studio-grade typography. |
| **Imagen 4** | `imagen-4.0-generate-001` | **High-Res Brand Photography & Hero Backgrounds:** Generate clean, studio-grade background textures and abstract brand patterns when a scraped website lacks high-res assets. |
| **Gemini Multimodal Vision Critic** | `gemini-3.1-flash` (Vision input) | **Visual QA Loop:** Passes a headless browser screenshot of the generated presentation or landing page back to Gemini Vision to catch overlapping text, broken logos, or off-brand color clashes automatically. |
| **Veo 3 (Optional Stretch)** | `veo-3.0-generate-001` | **Animated Title Slides & Social Reels:** Turn a static Nano Banana 2 hero image or product mockup into a subtle 5-second looping video background for the presentation cover slide or social ad output. |
| **Gemini Live / Audio (Optional Stretch)** | `gemini-3.1-flash-native-audio` | **Voice-Driven Brand Creative Director:** Talk directly to the Brand Advisor on Ivan's dashboard (*"Hey Markedown, make slide 3 more technical and swap the hero graphic"*). |

---

## Data Contract: `master_brand.json`

To decouple **Sebastian's** onboarding pipeline, **Lucas's** agentic generation engine, and **Ivan's** interactive dashboard, all three tracks share a single local source-of-truth schema (`data/master_brand.json`) that syncs into **Qontext** as structured markdown/context blocks:

```json
{
  "brand_id": "acme-corp",
  "source_url": "https://acme.example.com",
  "updated_at": "2026-11-28T13:00:00Z",
  "identity": {
    "name": "Acme Corp",
    "tagline": "Build faster with autonomous workflows.",
    "mission": "Empowering modern teams to automate routine operations.",
    "target_audience": "B2B SaaS engineering and product leaders",
    "tone_of_voice": ["authoritative", "concise", "forward-looking"],
    "keywords": ["automation", "velocity", "enterprise-ready"]
  },
  "visuals": {
    "colors": {
      "primary": "#0F172A",
      "secondary": "#3B82F6",
      "accent": "#F59E0B",
      "background": "#FFFFFF",
      "surface": "#F8FAFC",
      "text_primary": "#0F172A",
      "text_secondary": "#475569"
    },
    "typography": {
      "heading_font": "Inter",
      "body_font": "Plus Jakarta Sans",
      "mono_font": "JetBrains Mono",
      "scale": {
        "h1": "3.0rem",
        "h2": "2.25rem",
        "body": "1.125rem"
      }
    },
    "assets": {
      "logo_light": "https://acme.example.com/logo-light.svg",
      "logo_dark": "https://acme.example.com/logo-dark.svg",
      "favicon": "https://acme.example.com/favicon.ico",
      "hero_images": ["https://acme.example.com/hero.png"],
      "generated_assets": []
    },
    "layout_preferences": {
      "border_radius": "8px",
      "style_archetype": "minimal-technical",
      "density": "balanced"
    }
  },
  "learned_preferences": {
    "presentation_rules": [
      "Always use dark primary backgrounds for title and section divider slides.",
      "Limit bullet points to maximum 4 per slide."
    ],
    "visual_edit_rules": [
      "Keep product screenshots in dark-mode browser frames with subtle accent glow."
    ]
  }
}
```

---

## Core Tech Stack (Agentic Track)

- **LLM & Multimodal Suite:** **Google Gemini API** (`google-genai`, `langchain-google-genai`) — **Gemini 4 Argon** (`gemini-4-argon`), **Gemini 3.1 Flash** (`gemini-3.1-flash`), **Gemini 3.1 Flash-Lite** (`gemini-3.1-flash-lite`), and **Nano Banana 2 / Pro** (`gemini-3.1-flash-image` / `gemini-3-pro-image`) for conversational image/product editing.
- **Orchestration:** [LangGraph](https://github.com/langchain-ai/langgraph) (Stateful multi-agent graph, cyclic critique loops, checkpointing)
- **Shared Context & Long-Term Memory:** [Qontext](https://qontext.ai) (Centralized brand context repository, hybrid retrieval, MCP / API integration so every agent & product generator shares live brand memory)
- **Structured Outputs & Validation:** `Pydantic` v2
- **Presentation Rendering:**
  - **Interactive Web Deck (Primary for Ivan's Dashboard):** Structured Slide JSON + HTML/CSS (Reveal.js or Tailwind slide components injected with CSS variables from `master_brand.json`)
  - **Export Formats:** Marp (Markdown-to-slides) / `python-pptx` for downloadable `.pptx`
- **API Layer:** `FastAPI` with Server-Sent Events (SSE) for streaming agent progress and live slide/image edits to Ivan's frontend.

---

## Quickstart (Unified Demo App — One Command)

Start **all three tracks** (`onboarding/` on `:3100`, `platform/` on `:3200`, and `presentation/` Unified App + Agentic Engine on `:8000`) together and open **one streamlined URL**:

```bash
./start.sh --install   # first time (installs missing node_modules if needed)
./start.sh             # subsequent runs
```

Then open **`http://localhost:8000`** for the unified **Markedown Command Hub** connecting:
1. **Track 1 · Voice Onboarding** (`onboarding/` embedded live + 1-click Sync to Engine)
2. **Track 2 · Brand Platform & Copilot** (`platform/` embedded live with route tabs)
3. **Track 3 · Creation Studio** (LangGraph SSE Slide Decks, Business Documents, A4 Collateral, Landing Pages, Merch Lookbooks, Neon SVG Studio, Nano Banana Visuals, Motion Reels)
4. **Artifacts Gallery** (live preview modal with per-slide AI regeneration & Market Appeal Critic)
5. **Governance & Memory** (5-Pillar Brand Audit with 1-click patches, `DESIGN.md` Workbench, 4-Gate Compliance Firewall, and Qontext Memory)

---

## Quickstart — Local Docker + ClickHouse Setup

Everything (brands, design systems, sources, artifacts, chatbot history, onboarding sessions, activity & LLM telemetry) runs locally with free **ClickHouse** and auto-seeds the example brands on first boot:

```bash
# Optional: copy .env.example to .env and add GEMINI_API_KEY / GRADIUM_API_KEY / TAVILY_API_KEY
cp .env.example .env

# Build & start ClickHouse, Platform Dashboard, and Onboarding Guide in one command
docker compose up --build
```

| Service | URL | Notes |
| :--- | :--- | :--- |
| **Platform Dashboard** | `http://localhost:4320` | Brand kit, design systems, artifacts, assets, memory & Copilot |
| **Onboarding Guide** | `http://localhost:4310` | Voice/file/web brand intake — syncs straight into ClickHouse |
| **ClickHouse SQL Playground** | `http://localhost:8123/play` | User: `markedown` · Password: `markedown` · DB: `markedown` |

**Local dev with hot reload (only ClickHouse in Docker):**
```bash
docker compose up -d clickhouse
cd platform && npm install && npm run dev      # http://localhost:3200
cd onboarding && npm install && npm run dev    # http://localhost:3100
```

---

## Quickstart (Agentic Python Track)

1. **Create virtual environment & install dependencies:**
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install langgraph langchain-core langchain-google-genai google-genai Pillow pydantic fastapi uvicorn sse-starlette python-dotenv httpx
   ```

2. **Configure environment variables:**
   ```bash
   cp .env.example .env
   # Add GEMINI_API_KEY (and optional QONTEXT_API_KEY)
   ```

3. **Run with mock `master_brand.json` or Sebastian's onboarding output:**
   ```bash
   # Using sample brand
   python -m src.agents.graph --brand data/sample_master_brand.json --prompt "Pitch deck for Series A investors"

   # Using Sebastian's onboarding specimen (Mustermann Präzisionstechnik)
   python -m src.agents.graph --brand onboarding/data/examples/example-master_brand.json --prompt "Precision CNC capabilities pitch deck for machine builders"
   ```

4. **Start the API server & Sebastian's Onboarding App:**
   ```bash
   # Terminal 1: Agentic Generation Engine & Qontext API (port 8000)
   uvicorn src.api.server:app --reload --port 8000

   # Terminal 2: Sebastian's Voice-Guided Onboarding App (port 3100)
   cd onboarding && npm install && npm run dev
   ```
