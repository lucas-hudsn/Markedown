# Markedown — Agentic Branding & Marketing Design Platform

> **Team:**  
> - **Lucas:** Agentic Generation Engine, Shared Memory (`LangGraph` + `Qontext`) & Gemini Multimodal Suite  
> - **Sebastian:** Onboarding & Brand Extraction Pipeline (`URL -> master_brand.json`)  
> - **Ivan:** Interactive Web Dashboard, Live Artifact Canvas & Brand Controls

**Markedown** is an agentic branding and marketing design platform built with **LangGraph**, **Qontext**, and the **Next-Gen Google Gemini Model Suite** (**Gemini 4 Argon**, **Gemini 3.1 Flash**, and **Nano Banana 2 / Pro**). It ingests a company's website, extracts a canonical brand identity (`master_brand.json` + Qontext knowledge repository), and powers a fleet of context-aware agents that generate, visually edit, refine, and advise on brand-consistent artifacts—starting with **on-brand slide presentations** in the MVP and scaling to interactive web dashboards, merchandise, web templates, and document systems.


## Contents

- [High-Level Architecture](#high-level-architecture)
- [Team Split & Integration Boundaries](#team-split--integration-boundaries)
- [Gemini Model Suite Architecture (Core + Optional Editions)](#gemini-model-suite-architecture-core--optional-editions)
  - [Core MVP Models](#core-mvp-models)
  - [Optional & Multi-Modal Editions (Visuals, Merch & Interactive Polish)](#optional--multi-modal-editions-visuals-merch--interactive-polish)
- [Data Contract: master_brand.json](#data-contract-master_brandjson)
- [Core Tech Stack (Agentic Track)](#core-tech-stack-agentic-track)
- [Getting started](#getting-started)
  - [1. Prerequisites](#1-prerequisites)
  - [2. Clone and configure](#2-clone-and-configure)
  - [3. Run with Docker (recommended)](#3-run-with-docker-recommended)
  - [4. Run locally with hot reload (development)](#4-run-locally-with-hot-reload-development)
  - [5. First walkthrough](#5-first-walkthrough)
  - [Troubleshooting](#troubleshooting)
  - [Advanced: run the generation pipeline from the command line](#advanced-run-the-generation-pipeline-from-the-command-line)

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

## Getting started

Markedown runs as four services. With Docker, one command starts all of them:

| Service | What it is | Address |
| :--- | :--- | :--- |
| **Unified Studio** (`presentation/`) | The main app: command hub, creation studio, artifacts, governance, Brand Graph, Copilot | http://localhost:8000 |
| **Onboarding** (`onboarding/`) | Voice, file and web brand intake | http://localhost:4310 |
| **Platform** (`platform/`) | Brand kit, design systems, artifacts, assets, memory, Copilot | http://localhost:4320 |
| **ClickHouse** | Database for brands, sessions, artifacts, chat history and telemetry | http://localhost:8123/play |

You normally work in the Unified Studio on port 8000; it embeds onboarding and the platform.

### 1. Prerequisites

- **Git** and **Docker Desktop** (with Docker Compose v2). That is all you need to run the project.
- **A Google Gemini API key** for the AI features (Copilot, generation, onboarding analysis): create one at https://aistudio.google.com/apikey. Without a key everything starts, but the AI features do not work.
- Only for local development with hot reload (step 4): **Node.js 22+** and **Python 3.11+** (3.12 recommended).
- Optional: a **Gradium** key (realtime voice), a **Tavily** key (web research during onboarding), a **Qontext** key (remote brand memory).

### 2. Clone and configure

```bash
git clone https://github.com/lucas-hudsn/Markedown.git
cd Markedown
cp .env.example .env
```

Open `.env` and set at least `GEMINI_API_KEY`. Docker Compose reads only this root `.env`; the `.env` files inside `onboarding/` and `platform/` are used when you run those apps on their own.

| Variable | Needed for | Default |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | All AI features | empty: AI off |
| `GRADIUM_API_KEY` | Realtime voice in onboarding and Copilot | empty: browser speech fallback |
| `TAVILY_API_KEY` | Web research during onboarding | empty: keyless mode |
| `QONTEXT_API_KEY` | Remote brand memory in the studio | empty: local memory |
| `MODEL_PROVIDER` | `gemini`, or `spark` for local models through Ollama | `gemini` |
| `EXAMPLE_SET` | Example brand offered in onboarding | `telli` |
| `ONBOARDING_PORT`, `PLATFORM_PORT`, `PRESENTATION_PORT` | Host ports, if the defaults are taken | `4310`, `4320`, `8000` |

### 3. Run with Docker (recommended)

```bash
docker compose up -d --build
```

The first build takes a few minutes. On first start, ClickHouse creates its tables from `db/init/` and the platform loads the example brands (telli, Deutsche Bahn, Zalando) from `onboarding/local-examples/`.

Check that everything is up:

```bash
docker compose ps                         # four services, all "Up"
curl -s localhost:8000/api/health         # {"status":"ok", ...}
```

Then open **http://localhost:8000**.

**Everyday commands**

| Task | Command |
| :--- | :--- |
| Start everything | `docker compose up -d` |
| Apply code changes | `docker compose up -d --build` (or `--build <service>`, e.g. `platform`) |
| Apply `.env` changes | `docker compose up -d` |
| Follow one service's logs | `docker compose logs -f presentation` (or `onboarding`, `platform`, `clickhouse`) |
| Stop everything (data is kept) | `docker compose down` |
| Start over with an empty database | `docker compose down -v` (deletes all brands, sessions and chat history) |

Use `docker compose up`, not `docker compose start`: `start` only restarts containers that already exist.

### 4. Run locally with hot reload (development)

For working on the code, run the apps directly on your machine and keep only ClickHouse in Docker.

```bash
# once: Python environment for the presentation engine, Node dependencies for the two web apps
python3 -m venv .venv
.venv/bin/pip install -r presentation/requirements.txt

# stop the Docker versions of the apps (keeps ClickHouse and its data)
docker compose stop onboarding platform presentation

# start ClickHouse (if needed) and all three apps
./start.sh --install --with-db
```

`start.sh` loads the root `.env` and starts the studio on http://localhost:8000, onboarding on http://localhost:3100 and the platform on http://localhost:3200, all with hot reload. `Ctrl+C` stops all three. Leave out `--install` after the first run.

To run one app on its own instead:

```bash
cd platform   && npm install && npm run dev                            # http://localhost:3200
cd onboarding && npm install && npm run dev                            # http://localhost:3100
cd presentation && ../.venv/bin/uvicorn src.api.server:app --reload --port 8000
```

### 5. First walkthrough

1. Open http://localhost:8000. The **Copilot** chat is on the right of every page; the toggle in the top bar shows or hides it.
2. Go to **6 · Brand Graph** and ask the Copilot: *"Show me our accent colour"*. It selects the node in the graph and explains it.
3. Go to **1 · Onboard Brand** and pick the example **telli.com** to see onboarding read a real brand.
4. Go to **3 · Creation Studio** and create a slide deck for the active brand.

### Troubleshooting

| Symptom | Fix |
| :--- | :--- |
| Copilot or generation says the AI is not configured | Set `GEMINI_API_KEY` in the root `.env`, then `docker compose up -d` |
| A code change does not show up in Docker | Rebuild: `docker compose up -d --build` |
| `docker compose start` fails with "missing dependency clickhouse" | Run `docker compose up -d` instead |
| The studio shows "Platform dashboard isn't running yet" or an empty frame | Make sure all four services are up (`docker compose ps`), then reload |
| A port is already in use | Change `ONBOARDING_PORT`, `PLATFORM_PORT` or `PRESENTATION_PORT` in `.env`, or stop what uses it |
| `start.sh` says the virtualenv is missing | Create it as shown in step 4 |
| Local models (`MODEL_PROVIDER=spark`) do not answer | Install Ollama and pull `qwen3.8:27b`, `qwen3.5:9b`, `gemma4:12b` and `qwen3-vl:8b`; Docker reaches it at `http://host.docker.internal:11434` |

### Advanced: run the generation pipeline from the command line

```bash
cd presentation
../.venv/bin/python -m src.agents.graph --brand data/sample_master_brand.json --prompt "Pitch deck for Series A investors"
../.venv/bin/python -m src.agents.graph --brand ../onboarding/data/examples/example-master_brand.json --prompt "Precision CNC capabilities pitch deck for machine builders"
```
