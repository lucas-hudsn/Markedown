# Markedown — Agentic Branding & Marketing Design Platform

> **Branch:** `mvp/agentic-presentation-generator`  
> **Track Owner:** Lucas (Agentic Generation, Shared Memory & Orchestration)  
> **Team:** Lucas (Agentic Core & Artifact Generation) · Sebastian & Ivan (Onboarding, Brand Extraction & Web Platform)

**Markedown** is an agentic branding and marketing design platform built with **LangGraph** and **Qontext**. It ingests a company's website, extracts a canonical brand identity (`master_brand.json` + Qontext knowledge repository), and powers a fleet of context-aware agents that generate, refine, and advise on brand-consistent artifacts—starting with **on-brand slide presentations** in the MVP and scaling to interactive web dashboards, merchandise, web templates, and document systems.

---

## High-Level Architecture

```mermaid
flowchart LR
    subgraph Onboarding ["1. Onboarding (Sebastian & Ivan)"]
        URL["Website URL"] --> Scraper["Brand Extractor"]
        Scraper --> MasterJSON["master_brand.json"]
    end

    subgraph Memory ["2. Shared Context & Memory"]
        MasterJSON <--> Qontext[("Qontext\nContext Layer / MCP")]
        Qontext <--> BrandState["LangGraph Shared State"]
    end

    subgraph AgenticCore ["3. Agentic Generation Engine (Lucas - MVP)"]
        BrandState --> Planner["Outline & Narrative Agent"]
        Planner --> Designer["Slide Design & Layout Agent"]
        Designer --> Critic["Brand Consistency Critic"]
        Critic -->|Refinement Loop| Designer
        Critic -->|Approved| Renderer["Artifact Renderer\n(Reveal.js / Marp / PPTX / JSON)"]
    end

    subgraph Platform ["4. Interactive Dashboard & Multi-Product (Post-MVP)"]
        Renderer --> Dashboard["Interactive Artifact Canvas"]
        Dashboard -->|User Edits & Tweaks| Qontext
        BrandState --> Advisor["Brand Strategy Advisor Agent"]
        BrandState --> MultiOut["Merch · Web Design · Docs"]
    end
```

---

## Team Split & Integration Boundaries

| Area | Owners | Responsibilities | Key Handoff / Contract |
| :--- | :--- | :--- | :--- |
| **Onboarding & Extraction** | Sebastian & Ivan | Scrape target URL, extract colors, typography, logos, tone of voice, value propositions, and imagery into the local master JSON. | Produces `data/master_brand.json` matching the agreed JSON Schema. |
| **Agentic Generation & Memory (This Branch)** | Lucas | Sync `master_brand.json` with **Qontext**; build the **LangGraph** presentation generator workflow, Brand Critic loop, and Brand Advisor agent. | Consumes `master_brand.json` + user prompt; outputs structured slide deck JSON + rendered HTML/PPTX/Markdown deck. |
| **Interactive Platform & UI** | Sebastian & Ivan | Render generated artifacts in an interactive dashboard; allow live tweaking of brand tokens and artifact components. | Sends patch updates back to `master_brand.json` / Qontext so subsequent generations stay consistent. |

---

## Data Contract: `master_brand.json`

To decouple onboarding from the agentic generation pipeline during the hackathon, both tracks agree on a single local source-of-truth schema (`data/master_brand.json`) that also syncs into **Qontext** as structured markdown/context blocks:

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
      "hero_images": ["https://acme.example.com/hero.png"]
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
    ]
  }
}
```

---

## Core Tech Stack (Agentic Track)

- **Orchestration:** [LangGraph](https://github.com/langchain-ai/langgraph) (Stateful multi-agent graph, cyclic critique loops, checkpointing)
- **Shared Context & Long-Term Memory:** [Qontext](https://qontext.ai) (Centralized brand context repository, hybrid retrieval, MCP / API integration so every agent & product generator shares live brand memory)
- **Structured Outputs & Validation:** `Pydantic` v2
- **Presentation Rendering:**
  - **Interactive Web Deck (Primary for Dashboard):** Structured Slide JSON + HTML/CSS (Reveal.js or Tailwind slide components injected with CSS variables from `master_brand.json`)
  - **Export Formats:** Marp (Markdown-to-slides) / `python-pptx` for downloadable `.pptx`
- **API Layer:** `FastAPI` with Server-Sent Events (SSE) for streaming agent progress and live slide generation to Sebastian & Ivan's frontend.

---

## Planned Repository Structure (Agentic Branch)

```text
Markedown/
├── README.md
├── PLAN.md
├── pyproject.toml / requirements.txt
├── .env.example
├── data/
│   ├── master_brand.schema.json    # JSON Schema contract with Onboarding
│   └── sample_master_brand.json    # Mock brand data for immediate agent testing
└── src/
    ├── api/
    │   └── server.py               # FastAPI endpoints (/generate/presentation, /brand/sync, /advisor)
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
    │   │   ├── planner.py          # Generates narrative arc & slide-by-slide outline
    │   │   ├── slide_designer.py   # Generates content, layout archetype & styling per slide
    │   │   └── brand_critic.py     # Audits slides against tone, color contrast & brand rules
    │   └── advisor/
    │       └── brand_advisor.py    # Conversational agent for branding advice & live edits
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
   pip install langgraph langchain-core langchain-openai langchain-anthropic pydantic fastapi uvicorn python-dotenv httpx
   ```

2. **Configure environment variables:**
   ```bash
   cp .env.example .env
   # Add OPENAI_API_KEY / ANTHROPIC_API_KEY and QONTEXT_API_KEY
   ```

3. **Run with mock `master_brand.json` (before scraper is wired up):**
   ```bash
   python -m src.agents.graph --brand data/sample_master_brand.json --prompt "Pitch deck for Series A investors"
   ```

4. **Start the API server for Frontend integration:**
   ```bash
   uvicorn src.api.server:app --reload --port 8000
   ```
