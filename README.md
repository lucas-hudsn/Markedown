# Markedown — Agentic Branding & Marketing Design Platform

> **Team:**  
> - **Lucas:** Agentic Generation Engine, Shared Memory (`LangGraph` + `Qontext`) & Gemini Multimodal Suite  
> - **Sebastian:** Onboarding & Brand Extraction Pipeline (`URL -> master_brand.json`)  
> - **Ivan:** Interactive Web Dashboard, Live Artifact Canvas & Brand Controls

**Markedown** is an agentic branding and marketing design platform built with **LangGraph**, **Qontext**, and the **Google Gemini Model Suite**. It ingests a company's website, extracts a canonical brand identity (`master_brand.json` + Qontext knowledge repository), and powers a fleet of context-aware agents that generate, visually edit, refine, and advise on brand-consistent artifacts—starting with **on-brand slide presentations** in the MVP and scaling to interactive web dashboards, merchandise, web templates, and document systems.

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
        BrandState --> Planner["Outline & Narrative Agent\n(Gemini 2.5 Pro)"]
        Planner --> Designer["Slide Design & Layout Agent\n(Gemini 2.5 Flash)"]
        Designer --> NanoBanana["Visual Asset & Product Editor\n(Nano Banana)"]
        NanoBanana --> Critic["Multimodal Brand Critic\n(Gemini 2.5 Flash Vision)"]
        Critic -->|Refinement Loop| Designer
        Critic -->|Approved| Renderer["Artifact Renderer\n(Reveal.js / Marp / PPTX / JSON)"]
    end

    subgraph Platform ["4. Interactive Dashboard & Multi-Product (Ivan)"]
        Renderer --> Dashboard["Interactive Artifact Canvas"]
        Dashboard -->|User Edits & Tweaks| Qontext
        Dashboard -->|Visual Micro-Edits| NanoBanana
        BrandState --> Advisor["Brand Strategy Advisor Agent"]
        BrandState --> MultiOut["Merch · Web Design · Docs"]
    end
```

---

## Team Split & Integration Boundaries

| Area | Owner | Responsibilities | Key Handoff / Contract |
| :--- | :--- | :--- | :--- |
| **Onboarding & Brand Extraction** | **Sebastian** | Scrape target URL, extract colors, typography, logos, tone of voice, value propositions, and imagery into the local master JSON. | Produces `data/master_brand.json` matching the agreed JSON Schema. |
| **Agentic Generation & Memory** | **Lucas** | Sync `master_brand.json` with **Qontext**; build the **LangGraph** + **Gemini** presentation generator workflow, Nano Banana visual asset editor, Brand Critic loop, and Brand Advisor agent. | Consumes `master_brand.json` + user prompt; outputs structured slide deck JSON + rendered HTML/PPTX/Markdown deck & edited visual assets. |
| **Interactive Dashboard & Platform UI** | **Ivan** | Render generated artifacts in an interactive canvas; allow live tweaking of brand tokens, slide components, and natural-language image/product edits. | Sends patch updates back to `master_brand.json` / Qontext so subsequent generations stay consistent. |

---

## Gemini Model Suite Architecture (Core + Optional Editions)

We use a single **Google Gemini API Key** (`GEMINI_API_KEY`) via `google-genai` and `langchain-google-genai`, routing each task in the LangGraph workflow to the specialized Gemini model best suited for latency, reasoning, or multimodal editing:

### Core MVP Models
| Model | Role in Markedown | Why It Fits |
| :--- | :--- | :--- |
| **Gemini 2.5 Pro** (`gemini-2.5-pro`) | **Narrative Planner & Brand Advisor** | Deep reasoning over `master_brand.json` + Qontext memory to structure persuasive pitch decks, audit brand positioning, and resolve complex multi-slide consistency constraints. |
| **Gemini 2.5 Flash** (`gemini-2.5-flash`) | **Fast Slide Designer & Multimodal Critic** | High-speed structured JSON output (`SlideDeck` AST) and vision-based inspection of rendered slide screenshots to verify color contrast, text density, and brand alignment. |
| **Gemini 2.5 Flash-Lite** (`gemini-2.5-flash-lite`) | **Real-Time Micro-Copy & Dashboard Autocomplete** | Sub-second latency for Ivan's interactive dashboard when users click *"Make headline punchier"*, *"Shorten bullets"*, or translate slide copy on the fly. |

### Optional & Multi-Modal Editions (Visuals, Merch & Interactive Polish)
| Gemini Capability | Codename / Model ID | Use Cases in Markedown |
| :--- | :--- | :--- |
| **Nano Banana** (Gemini Native Image Editing & Generation) | `gemini-2.5-flash-image` / Nano Banana | **1. Minor Product & Asset Edits:** Take a scraped product photo or slide graphic and make conversational micro-edits (*"Remove background, place product on a `#0F172A` slate pedestal, add subtle `#F59E0B` rim lighting"*).<br>**2. On-Brand Slide Visuals:** Generate cohesive illustrations or restyle existing hero images to match the brand's exact hex palette while preserving subject consistency.<br>**3. Instant Merch & Swag Mockups:** Composite the brand's extracted logo and tagline onto t-shirts, tote bags, coffee mugs, and event booths with realistic fabric/lighting physics. |
| **Imagen 3 / 4** | `imagen-3.0-generate-002` | **High-Res Brand Photography & Hero Backgrounds:** Generate clean, studio-grade background textures and abstract brand patterns when a scraped website lacks high-res assets. |
| **Gemini Multimodal Vision Critic** | `gemini-2.5-flash` (Vision input) | **Visual QA Loop:** Passes a headless browser screenshot of the generated presentation or landing page back to Gemini Vision to catch overlapping text, broken logos, or off-brand color clashes automatically. |
| **Veo (Optional Stretch)** | `veo-2.0-generate-001` | **Animated Title Slides & Social Reels:** Turn a static Nano Banana hero image or product mockup into a subtle 5-second looping video background for the presentation cover slide or social ad output. |
| **Gemini Live / Audio (Optional Stretch)** | `gemini-2.5-flash-native-audio` | **Voice-Driven Brand Creative Director:** Talk directly to the Brand Advisor on Ivan's dashboard (*"Hey Markedown, make slide 3 more technical and swap the hero graphic"*). |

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

- **LLM & Multimodal Suite:** **Google Gemini API** (`google-genai`, `langchain-google-genai`) — Gemini 2.5 Pro, Gemini 2.5 Flash, Gemini 2.5 Flash-Lite, and **Nano Banana** (`gemini-2.5-flash-image`) for conversational image/product editing.
- **Orchestration:** [LangGraph](https://github.com/langchain-ai/langgraph) (Stateful multi-agent graph, cyclic critique loops, checkpointing)
- **Shared Context & Long-Term Memory:** [Qontext](https://qontext.ai) (Centralized brand context repository, hybrid retrieval, MCP / API integration so every agent & product generator shares live brand memory)
- **Structured Outputs & Validation:** `Pydantic` v2
- **Presentation Rendering:**
  - **Interactive Web Deck (Primary for Ivan's Dashboard):** Structured Slide JSON + HTML/CSS (Reveal.js or Tailwind slide components injected with CSS variables from `master_brand.json`)
  - **Export Formats:** Marp (Markdown-to-slides) / `python-pptx` for downloadable `.pptx`
- **API Layer:** `FastAPI` with Server-Sent Events (SSE) for streaming agent progress and live slide/image edits to Ivan's frontend.

---

## Planned Repository Structure (Agentic Branch)

```text
Markedown/
├── README.md
├── PLAN.md
├── pyproject.toml / requirements.txt
├── .env.example
├── data/
│   ├── master_brand.schema.json    # JSON Schema contract with Sebastian & Ivan
│   └── sample_master_brand.json    # Mock brand data for immediate agent testing
└── src/
    ├── api/
    │   └── server.py               # FastAPI endpoints (/generate/presentation, /edit/visual, /brand/sync, /advisor)
    ├── context/
    │   ├── brand_store.py          # Local master_brand.json loader & watcher
    │   └── qontext_client.py       # Qontext SDK/MCP adapter for shared cross-agent memory
    ├── models/
    │   ├── brand.py                # Pydantic models for master_brand.json
    │   └── presentation.py         # Pydantic models for SlideDeck, Slide, Layout, ThemeTokens
    ├── agents/
    │   ├── graph.py                # Main LangGraph state machine
    │   ├── nodes/
    │   │   ├── context_loader.py   # Pulls brand JSON + Qontext historical preferences
    │   │   ├── planner.py          # Gemini 2.5 Pro narrative arc & slide-by-slide outline
    │   │   ├── slide_designer.py   # Gemini 2.5 Flash content, layout archetype & styling per slide
    │   │   ├── visual_editor.py    # Optional Nano Banana node for on-brand image generation & minor product edits
    │   │   └── brand_critic.py     # Audits slides against tone, color contrast & brand rules
    │   └── advisor/
    │       └── brand_advisor.py    # Conversational Gemini agent for branding advice & live edits
    └── renderers/
        ├── html_deck.py            # Generates self-contained themed HTML/Reveal.js deck
        └── pptx_exporter.py        # Optional PPTX export
```

---

## Quickstart (Local Development)

1. **Create virtual environment & install dependencies:**
   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   pip install langgraph langchain-core langchain-google-genai google-genai Pillow pydantic fastapi uvicorn python-dotenv httpx
   ```

2. **Configure environment variables:**
   ```bash
   cp .env.example .env
   # Add GEMINI_API_KEY (and QONTEXT_API_KEY)
   ```

3. **Run with mock `master_brand.json` (before Sebastian's scraper is wired up):**
   ```bash
   python -m src.agents.graph --brand data/sample_master_brand.json --prompt "Pitch deck for Series A investors"
   ```

4. **Start the API server for Ivan's Frontend Dashboard:**
   ```bash
   uvicorn src.api.server:app --reload --port 8000
   ```
