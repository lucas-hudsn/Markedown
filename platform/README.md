# Markedown Platform (`platform/`)

Interactive Next.js brand operations dashboard, ClickHouse persistence layer, and multimodal AI Copilot for inspecting, editing, and generating brand assets from `master_brand.json`.

> This README is structured as an architecture and contract reference for engineers and LLMs working in `platform/`.

---

## 1. Runtime Stack & Design Principles

| Layer | Technology | Notes |
| --- | --- | --- |
| Framework | Next.js 16 (`App Router`, Turbopack), React 19, TypeScript | Dynamic SSR (`force-dynamic`), dev port `3200` (Docker maps `4320:3200`) |
| Database & Blob Store | ClickHouse via `@clickhouse/client` | Single runtime store for JSON entities, chat history, telemetry, and base64 binary files |
| AI / Multimodal | Direct REST `fetch` to Google Gemini (`v1beta`) | Zero external AI SDK dependencies; chat, vision, audio transcription, and image generation share `GEMINI_API_KEY` |
| Voice (optional) | Gradium realtime WebSocket ASR/TTS + browser fallback | Server mints single-use tokens (`/api/voice/token`); falls back to `MediaRecorder` + Gemini transcription + Web `SpeechSynthesis` |
| Styling & Icons | Plain semantic CSS in `src/app/globals.css` + `lucide-react` | No Tailwind/component-lib runtime; all colors/radii/spacing use `:root` CSS custom properties |

**Core invariants:**
- **Zero runtime local disk persistence.** All reads/writes go through ClickHouse. Local disk (`SEED_EXAMPLES_DIR`, default `../onboarding/local-examples`) is read once at first boot when `markedown.brands` is empty (`ensureSeeded()`).
- **Strict client/server split in `src/lib/`.**
  - **Client-safe (isomorphic/browser):** `brand.ts`, `copilot.ts`, `demo.ts`, `routes.ts`, `types.ts`, `voice.ts`.
  - **Server-only:** `clickhouse.ts`, `db.ts`, `load-brand.ts`, `seed.ts`, `llm.ts`, `image-gen.ts`, `brand-tools.ts`.
- **Single workspace state owner.** `RootLayout` (`src/app/layout.tsx`) loads all brands from ClickHouse on every request and passes them to `DashboardShell` (`src/components/Dashboard.tsx`), which mounts `<Workspace key={brand.brand_id}>` and exposes state via `useDashboard()`.

---

## 2. Directory Map

```text
platform/
├── next.config.mjs                    # Rewrites /generated/:brand/:file -> /api/assets/file/:brand/:file
├── public/pcm-worklet.js              # AudioWorklet processor for Gradium 24 kHz PCM mic capture
├── tests/chat-image-input.test.mjs    # Node built-in test for reference image validation & prompts
└── src/
    ├── app/
    │   ├── layout.tsx                 # SSR brand hydration + Caprasimo/Figtree Google fonts + DashboardShell
    │   ├── globals.css                # Complete design token sheet (:root vars) and component classes
    │   ├── page.tsx                   # Renders Overview (same as /overview)
    │   ├── {overview,brand-kit,design-systems,artifacts,assets,memory,brands}/page.tsx
    │   └── api/
    │       ├── brand/route.ts         # GET brand bundle; PATCH publish brand edits
    │       ├── chat/route.ts          # GET/DELETE chat history; POST streaming NDJSON Copilot agent loop
    │       ├── artifacts/route.ts     # GET/POST/DELETE brand artifacts
    │       ├── assets/generate/route.ts           # POST direct Gemini image generation (Assets page)
    │       ├── assets/file/[brand]/[file]/route.ts # GET binary image from ClickHouse files (scope: "generated")
    │       ├── design-systems/route.ts # GET design-systems index or per-doc JSON
    │       ├── sources/route.ts       # GET extracted source metadata or raw binary (?raw=1)
    │       ├── file/route.ts          # GET onboarding upload PNGs (scope: "upload")
    │       ├── health/route.ts        # GET ClickHouse connectivity check
    │       └── voice/{token,transcribe}/route.ts  # Gradium token minting & Gemini audio transcription
    ├── components/
    │   ├── Dashboard.tsx              # DashboardShell, Workspace, DashboardContext (useDashboard), layout chrome
    │   ├── Sidebar.tsx                # Collapsible left nav + active brand switcher chip
    │   ├── GlobalSearch.tsx           # Cmd/Ctrl+K command palette across fields, palette, docs, artifacts, rules, sources
    │   ├── Copilot.tsx                # Right-hand AI chat panel (text, voice, drag/drop/paste/picker image refs)
    │   ├── ChatMarkdown.tsx           # Zero-dep Markdown renderer + live sandboxed HTML/SVG artifact preview cards
    │   ├── FieldEditor.tsx            # Right-hand drawer for editing single brand fields (color/contrast, font, list, text)
    │   ├── ImagePreview.tsx           # Click-to-enlarge image card + lightbox modal (reused across chat, assets, editor)
    │   ├── ArtifactViewer.tsx         # Modal viewer for HTML docs, slide decks, images, and Brand Critic findings
    │   ├── SourceViewer.tsx           # Modal viewer for onboarding source PDFs/URLs, page labels, extracted tokens
    │   ├── Overview.tsx               # KPIs, brand health bar, marks, palette strip, recent artifacts & activity
    │   ├── BrandKit.tsx               # Inline & drawer editing for identity, colors, palette, typography, layout, sources
    │   ├── DesignSystemsPage.tsx      # Per-document design system viewer (specs, blocks, contrast, rules, CSS vars)
    │   ├── ArtifactsPage.tsx          # Filterable artifact list (Decks / Documents / Visuals) + ArtifactsTable.tsx
    │   ├── AssetsPage.tsx             # Brand marks (logo_light/logo_dark/favicon) + Nano Banana visual generator
    │   ├── MemoryPage.tsx             # Learned presentation rules (pause/edit/add), avoid lists, activity log
    │   ├── IntegrationsPage.tsx       # Tool directory (Gemini, Claude, ChatGPT, Claude Code, Codex): preview, mock data + IntegrationLogos.tsx
    │   ├── BrandsPage.tsx             # Multi-brand switcher cards
    │   └── {Dialogs,HealthBar,ArtifactsTable}.tsx
    └── lib/
        ├── types.ts                   # MasterBrand, OnboardingExtension, DesignSystemIndex, DocumentDesignSystem
        ├── brand.ts                   # Pure dot-path get/set, WCAG contrast, fileHealth(), publishPending(), labels
        ├── copilot.ts                 # Message, ChatImageAttachment, ClientAction, ChatStreamEvent, greeting()
        ├── demo.ts                    # Artifact types, starter seed artifacts, activity/suggestion helpers
        ├── routes.ts                  # PageName <-> pathname mapping
        ├── voice.ts                   # Browser VoiceEngine (Gradium WS + MediaRecorder/SpeechSynthesis fallback)
        ├── clickhouse.ts              # Singleton ClickHouse client, DDL ensureSchema(), chQuery/chInsert/chCommand
        ├── db.ts                      # Typed CRUD over all ClickHouse tables
        ├── seed.ts                    # Idempotent first-boot importer from onboarding/local-examples/*/output/
        ├── load-brand.ts              # Server facade over db.ts for brands, brand-file.json, and design systems
        ├── llm.ts                     # Gemini generateWithTools() REST client + chat/fast model fallback chains
        ├── image-gen.ts               # Gemini image generation + reference image parsing, storage & brand-scoped loading
        └── brand-tools.ts             # All 11 Copilot Gemini tool declarations & server-side executors
```

---

## 3. Architecture & Core Data Flows

```mermaid
flowchart LR
    subgraph Browser ["Client (DashboardShell / Workspace)"]
        Pages["Pages\nOverview · BrandKit · DesignSystems\nArtifacts · Assets · Memory\nIntegrations · Brands"]
        CopilotUI["Copilot Panel\nText · Voice · Image Drop/Paste"]
        Editor["FieldEditor"]
        State["Workspace State\nbrand · artifacts · messages · activity"]
        Pages <--> State
        CopilotUI <--> State
        Editor <--> State
    end

    subgraph API ["Next.js Route Handlers (/api/*)"]
        BrandAPI["/api/brand"]
        ChatAPI["/api/chat\n(NDJSON Stream)"]
        AssetAPI["/api/assets/generate\n/api/assets/file/:b/:f"]
        ReadAPIs["/api/artifacts\n/api/design-systems\n/api/sources · /api/file"]
        VoiceAPI["/api/voice/token\n/api/voice/transcribe"]
    end

    subgraph Libs ["Server Logic"]
        Tools["brand-tools.ts\n11 Gemini tools"]
        LLM["llm.ts\nGemini Chat/Vision"]
        ImgGen["image-gen.ts\nGemini Image + Refs"]
        DB["db.ts + seed.ts"]
    end

    CH[("ClickHouse\nmarkedown.*")]
    Gemini["Google Gemini API"]
    Gradium["Gradium WS (optional)"]

    State <--> BrandAPI
    CopilotUI <--> ChatAPI
    Pages <--> AssetAPI
    Pages <--> ReadAPIs
    CopilotUI <--> VoiceAPI
    CopilotUI -.-> Gradium

    ChatAPI --> LLM --> Gemini
    ChatAPI --> Tools --> ImgGen --> Gemini
    AssetAPI --> ImgGen
    VoiceAPI --> Gemini
    BrandAPI --> DB
    ChatAPI --> DB
    Tools --> DB
    ImgGen --> DB
    ReadAPIs --> DB
    DB <--> CH
```

### 3.1 SSR Hydration & First-Boot Seeding
1. Every page request passes through `src/app/layout.tsx` (`dynamic = "force-dynamic"`).
2. `loadBrands()` -> `dbListBrands()` -> `ensureSeeded()`.
3. `ensureSeeded()` runs `ensureSchema()` (creates database + all 8 tables if missing). If `markedown.brands` has 0 active rows, it scans `SEED_EXAMPLES_DIR` (`../onboarding/local-examples`) for `<brand>/output/master_brand.json` and imports:
   - `master_brand.json` + `brand-file.json` into `brands`
   - `design-systems/*.json` (`index.json` stored as `doc_id = "_index"`) into `design_systems`
   - Extracted source metadata into `sources` and bundled PDFs/images into `files` (`scope = "source"`)
   - Starter `ARTIFACTS` from `src/lib/demo.ts` into `artifacts`
   - Initial activity entries into `events`
4. On the client, `<Workspace key={brand.brand_id}>` hydrates `artifacts`, `activity`, and `chat_messages` via `GET /api/brand?brandId=...` and `GET /api/chat?brandId=...`.

### 3.2 Brand Field Edits
- Edits from `BrandKit` (inline), `FieldEditor` (drawer), `AssetsPage` (mark assignment), or `MemoryPage` call `commitEdits(patch)` in `Dashboard.tsx`:
  1. Optimistically applies `publishPending(brand, patch)` (updates dot-path, marks `field_status` as `"confirmed"`, bumps `onboarding.rule_set_version`, sets `updated_at`).
  2. Sends `PATCH /api/brand` with `{ brandId, pending, actor, summary }`.
  3. Server persists a new row to `brands` (ClickHouse `ReplacingMergeTree(updated_ms)`) and appends `"activity"` + `"brand_revision"` rows to `events`.

### 3.3 Copilot Streaming Agent Loop (`POST /api/chat`)
1. Client sends `{ brandId, messages, page, scopes, via }` and reads an `application/x-ndjson` stream of `ChatStreamEvent`s:
   - `status` (live spinner status)
   - `user_images` (persisted `/generated/...` URLs replacing client `data:` URLs)
   - `tool_start` / `tool_end` (live tool activity dropdown + refs)
   - `done` (`{ text, model, refs, tools, actions, images }`)
   - `error`
2. Server builds a system prompt containing the full current `master_brand.json`, tracked artifact summaries, file health %, and rules.
3. Server runs up to `MAX_TOOL_STEPS = 10` iterations of `generateWithTools()`:
   - If Gemini returns `functionCall` parts, each tool executes via `executeBrandTool(name, args, ctx)` in `src/lib/brand-tools.ts`, mutating `ctx.brand` / ClickHouse immediately and queueing `ClientAction`s (`brand_published`, `open_editor`, `navigate`, `image_generated`, `artifact_saved`).
   - Tool results are appended as `functionResponse` parts and sent back to Gemini until a final text response is produced.
4. User and agent messages (with `refs`, `tools`, `images`, `actions`) are persisted in `chat_messages`, telemetry is logged in `events` (`event_type = "model_call"`), and the client replays `ev.actions` to update live React state without a reload.

### 3.4 Chat Reference Images & Logo/Visual Generation
1. In `Copilot.tsx`, users can **drag-and-drop** onto the panel, **paste** from clipboard, or use the **file picker** (`ImagePlus`, up to 4 images: PNG, JPEG, WebP, GIF, SVG; max 15 MB raw).
   - SVGs are rasterized to PNG via offscreen `<canvas>` (Gemini does not accept `image/svg+xml` as `inlineData`); files > 2 MB are scaled to ≤ 1600 px while preserving PNG transparency.
   - Staged attachments render as `compact` `ImagePreview` cards with click-to-enlarge lightbox and remove (`X`) buttons.
2. On `POST /api/chat`:
   - Incoming `data:image/*` URLs are validated (`parseImageDataUrl`: PNG/JPEG/WebP/GIF, ≤ 8 MB decoded), saved to ClickHouse `files` (`scope = "generated"`, key `<brand>/ref-<ts>-<hex>.<ext>`), and mapped to `/generated/<brand>/<file>`.
   - `user_images` event swaps the client message's temporary `data:` URL to the lightweight `/generated/...` URL so future turns and page reloads avoid re-uploading base64 blobs.
   - `toGeminiContents()` attaches `{ inlineData: { mimeType, data } }` (up to 6 inline images across the last 16 messages, newest first) so Copilot can visually inspect attached images.
3. When Copilot calls `generate_brand_image`:
   - Resolves explicit `reference_image_urls` via brand-scoped `loadStoredBrandImage()` (only `data:image/*`, same-brand `/generated/<brand>/<file>`, or `/api/file?...` — never external URLs, preventing SSRF), or automatically uses the current turn's attached reference images (`ctx.turnReferenceImages`) / previous turn's references when `use_reference_images: true`.
   - `generateBrandAssetImage()` sends reference `inlineData` parts + reference-aware prompt (`buildBrandImagePrompt`) to Gemini image models (`gemini-3-pro-image` -> `gemini-3.1-flash-image`), saves the output to `files` (`scope = "generated"`), commits the URL onto `master_brand.json` (`logo_light`, `logo_dark`, `favicon`, `hero_images`, or `generated_assets`), creates a `"Visuals"` artifact in `artifacts`, and returns the image to the chat bubble.

### 3.5 Voice Pipeline
- `Dashboard.tsx` probes `GET /api/voice/token?check=1` on mount and configures `VoiceEngine` (`src/lib/voice.ts`):
  - **Gradium mode (`GRADIUM_API_KEY` set):** Server mints ephemeral WS tokens; browser streams 24 kHz PCM via `public/pcm-worklet.js` to Gradium ASR and plays 48 kHz PCM from Gradium TTS.
  - **Browser + Gemini fallback (no Gradium key):** `MediaRecorder` captures audio with RMS silence detection, POSTs to `/api/voice/transcribe` (Gemini audio), and speaks replies with `window.speechSynthesis`.
- Voice turns pass `via: "voice"` to `/api/chat`, which activates fast model fallbacks with `thinkingBudget: 0` and instructs Copilot to reply in 1–2 spoken sentences.

---

## 4. Data Contracts & ClickHouse Schema

ClickHouse DDL is defined in both `../db/init/01_schema.sql` and `src/lib/clickhouse.ts` (`ensureSchema()`).

| Table | Engine | Order Key | Used By Platform |
| --- | --- | --- | --- |
| `brands` | `ReplacingMergeTree(updated_ms)` | `(brand_id)` | Full `MasterBrand` JSON in `payload` + onboarding `brand-file.json` in `brand_file_json` |
| `design_systems` | `ReplacingMergeTree(updated_ms)` | `(brand_id, doc_id)` | Index (`doc_id = "_index"`) + per-document design specs (`pitch-deck`, `invoice`, etc.) |
| `sources` | `ReplacingMergeTree(updated_ms)` | `(brand_id, source_key)` | Onboarding source previews (labels, extracted colors/fonts, evidence samples) |
| `artifacts` | `ReplacingMergeTree(updated_ms)` | `(brand_id, artifact_id)` | Decks, HTML docs, templates, generated visuals + Brand Critic scores/findings |
| `chat_messages` | `MergeTree()` | `(brand_id, channel, created_at, seq)` | Persisted Copilot history (`channel = "copilot"`), metadata (`refs`, `tools`, `images`, `actions`) in `payload` |
| `events` | `MergeTree()` | `(brand_id, event_type, created_at, event_id)` | `event_type` in `activity`, `brand_revision`, `model_call` |
| `files` | `ReplacingMergeTree(updated_ms)` | `(scope, file_key)` | Base64 binaries: `scope = "generated"` (AI images & chat refs), `"source"` (seeded PDFs), `"upload"` (onboarding uploads/logos) |
| `onboarding_sessions` | `ReplacingMergeTree(updated_ms)` | `(session_id)` | Owned by `onboarding/` service |

**Query conventions:**
- Mutable tables (`brands`, `design_systems`, `sources`, `artifacts`, `files`) use `FINAL` and `is_deleted = 0`; updates insert a new row with a higher `updated_ms`, deletes insert a tombstone row with `is_deleted = 1`.
- Complex objects are stored losslessly as ZSTD-compressed JSON in `payload` alongside typed filter/sort columns.

### `MasterBrand` (`src/lib/types.ts`)
- `brand_id`, `source_url`, `updated_at`
- `identity`: `name`, `tagline`, `mission`, `target_audience`, `tone_of_voice[]`, `keywords[]`
- `visuals.colors`: `primary`, `secondary`, `accent`, `background`, `surface`, `text_primary`, `text_secondary`
- `visuals.typography`: `heading_font`, `body_font`, `mono_font`, `scale`
- `visuals.assets`: `logo_light`, `logo_dark`, `favicon`, `hero_images[]`, `generated_assets[]`
- `visuals.layout_preferences`: `border_radius`, `style_archetype`, `density`
- `learned_preferences`: `presentation_rules[]`, `visual_edit_rules[]`
- `onboarding`: `summary`, `vision`, `sector`, `palette[]`, `type_scale[]`, `document_plan[]`, `field_status` (drives `fileHealth()`), `avoid.{colors,fonts}`, `sources[]`, `rule_set_version`

---

## 5. HTTP API Reference

| Endpoint | Methods | Purpose |
| --- | --- | --- |
| `/api/brand` | `GET`, `PATCH` | `GET ?brandId=` returns `{ brand, designSystems, artifacts, activity }`. `PATCH` applies `pending` dot-path patch or full `brand` and returns updated `{ brand, activity }`. |
| `/api/chat` | `GET`, `POST`, `DELETE` | `GET ?brandId=` loads Copilot history. `DELETE ?brandId=` clears history. `POST` runs multimodal tool-calling loop and streams NDJSON `ChatStreamEvent`s. |
| `/api/artifacts` | `GET`, `POST`, `DELETE` | List, upsert, or soft-delete brand artifacts (`?brandId=&artifactId=`). |
| `/api/assets/generate` | `POST` | Direct image generation from Assets page (`{ brandId, prompt, kind }`); creates `"Visuals"` artifact and logs `model_call`. |
| `/api/assets/file/[brand]/[file]` | `GET` | Serves binary image from `files` (`scope = "generated"`). Also exposed via rewrite `/generated/:brand/:file`. |
| `/api/design-systems` | `GET` | `?brandId=` returns `{ index, doc }` (first doc); `&docId=` returns `{ doc }`. |
| `/api/sources` | `GET` | `?brandId=&sha256=&name=` returns source preview + `fileUrl`; `&raw=1` streams stored binary PDF/image. |
| `/api/file` | `GET` | `?sessionId=&name=` serves onboarding-extracted PNG from `files` (`scope = "upload"`). |
| `/api/voice/token` | `GET` | `?check=1` reports Gradium availability; default mints single-use Gradium WS token. |
| `/api/voice/transcribe` | `POST` | `multipart/form-data` `audio` blob -> Gemini transcript `{ text, model }`. |
| `/api/health` | `GET` | ClickHouse ping (`200` / `503`). |

---

## 6. Copilot Tools & Model Configuration

### Gemini Tools (`src/lib/brand-tools.ts`)

| Tool | Mutates DB? | Emits `ClientAction`? | Purpose |
| --- | --- | --- | --- |
| `get_brand_details` | No | No | Read a section of `master_brand.json` (`all`, `identity`, `colors`, `palette`, `typography`, `assets`, `layout`, `rules`, `health`, `sources`). |
| `get_artifact_details` | No | No | List all artifacts or inspect one artifact's Brand Critic findings + linked design system. |
| `save_artifact` | Yes (`artifacts`) | `artifact_saved` | Persist an HTML document, slide deck, or template to ClickHouse. |
| `get_design_system` | No | No | Read `design-systems` `_index` or a specific document spec (`pitch-deck`, `invoice`, etc.). |
| `get_brand_evidence` | No | No | Query raw onboarding `brand-file.json` (`summary`, `tokens`, `rules`, `exemplars`, `questions`, `evidence`). |
| `check_color_contrast` | No | No | Compute WCAG 2.1 contrast ratios (AA normal/large, AAA) and avoid-list check. |
| `update_brand_field` | Yes (`brands`) | `brand_published` | Validate and immediately publish a dot-path field update (hex/font avoid warnings included). |
| `manage_brand_rule` | Yes (`brands`) | `brand_published` | `add` / `edit` / `remove` on `presentation_rules`, `visual_edit_rules`, `avoid_colors`, `avoid_fonts`. |
| `open_field_editor` | No | `open_editor` | Open `FieldEditor` drawer pre-filled with a suggested value. |
| `navigate_page` | No | `navigate` | Switch active dashboard route (`Brands`, `Overview`, `Brand kit`, `Design systems`, `Artifacts`, `Assets`, `Memory`, `Integrations`). |
| `generate_brand_image` | Yes (`files`, `brands`, `artifacts`) | `brand_published`, `artifact_saved`, `image_generated` | Generate `logo_light`, `logo_dark`, `favicon`, `hero_image`, or `visual` via Gemini Image with optional chat/asset reference images (`reference_image_urls`, `use_reference_images`). |

### Environment Variables & Model Fallback Chains

Configured in `platform/.env` (see `platform/.env.example`):

| Variable | Default / Fallback Chain | Used In |
| --- | --- | --- |
| `GEMINI_API_KEY` | *(required for AI features)* | `llm.ts`, `image-gen.ts`, `api/voice/transcribe` |
| `GEMINI_CHAT_MODEL` | `gemini-4-neon` -> `gemini-4-hydrogen` -> `gemini-3.8-flash` | `llm.ts` (text chat) |
| `GEMINI_FAST_MODEL` | `gemini-4-hydrogen` -> `gemini-3.8-flash` -> `GEMINI_CHAT_MODEL` | `llm.ts` (voice chat, `thinkingBudget: 0`) |
| `GEMINI_AUDIO_MODEL` | `gemini-4-hydrogen` -> `gemini-3.8-flash` -> `gemini-4-neon` | `api/voice/transcribe` |
| `GEMINI_IMAGE_MODEL` | `gemini-3-pro-image` -> `gemini-3.1-flash-image` | `image-gen.ts` |
| `GRADIUM_API_KEY`, `GRADIUM_VOICE_ID`, `GRADIUM_LANGUAGE` | optional (`Bla6SbVMczYnOhfK`, `en`) | `api/voice/token` |
| `CLICKHOUSE_URL`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_DATABASE` | `http://localhost:8123`, `markedown`, `markedown`, `markedown` | `clickhouse.ts` |
| `SEED_EXAMPLES_DIR` | `../onboarding/local-examples` (Docker: `/app/seed-examples`) | `seed.ts` |

Model fallback only triggers on HTTP `400` or `404` (alias unavailable on key); other errors surface immediately.

---

## 7. Pages, Navigation & UI Conventions

- **Routes (`src/lib/routes.ts`):** `/` & `/overview` (`Overview`), `/brand-kit` (`BrandKit`), `/design-systems` (`DesignSystemsPage`), `/artifacts` (`ArtifactsPage`), `/assets` (`AssetsPage`), `/memory` (`MemoryPage`), `/integrations` (`IntegrationsPage`, a preview: mock data in `src/lib/integrations.ts`, nothing connects yet), `/brands` (`BrandsPage`).
- **Right-hand slot (`Dashboard.tsx`):** Mutually exclusive panel state `editing ? "editor" : chatOpen ? "chat" : "rail"`. Below `1100px` viewport width, `FieldEditor` and `Copilot` render with `data-overlay="true"` (`position: fixed`).
- **Markdown & HTML previews (`ChatMarkdown.tsx`):** Zero-dependency parser supporting headings, tables, hex color swatches on inline code, `ImagePreview` thumbnails, and interactive sandboxed `<iframe srcDoc>` cards for HTML/SVG blocks (auto-rewriting relative `<img src>` to real brand asset URLs).
- **Styling rules (`src/app/globals.css`):**
  - Use existing `:root` CSS variables (`--color-bg`, `--color-surface`, `--color-text`, `--color-accent*`, `--color-accent-2*`, `--color-neutral-100..900`, `--color-divider`, `--radius-*`, `--space-*`, `--shadow-*`).
  - Reuse shared CSS classes (`.panel`, `.btn`, `.input`, `.tag`, `.composer`, `.chips`, `.plain`, `.ellipsis`) and shared components (`ImagePreview`, `HealthBar`, `ArtifactsTable`).
  - Use `lucide-react` for icons.

---

## 8. Commands & Verification

```bash
# Start ClickHouse locally (from repo root)
docker compose up -d clickhouse

# Development server (http://localhost:3200)
npm --prefix platform run dev

# Static typecheck & production build
npm --prefix platform run typecheck
npm --prefix platform run build

# Reference-image validation & prompt unit tests (Node 24+)
node --test platform/tests/chat-image-input.test.mjs
```

---

## 9. Common Pitfalls When Modifying `platform/`

1. **Importing server modules from client components:** Never import `db.ts`, `clickhouse.ts`, `load-brand.ts`, `llm.ts`, or `image-gen.ts` (except `import type`) in `"use client"` components; shared types live in `copilot.ts`, `types.ts`, `brand.ts`, and `demo.ts`.
2. **Reading mutable ClickHouse tables without `FINAL`:** Always query `brands`, `design_systems`, `sources`, `artifacts`, and `files` with `FINAL WHERE ... is_deleted = 0` so soft-deletes and latest revisions resolve correctly.
3. **Cross-brand file access / SSRF:** Any server-side image loading must go through `loadStoredBrandImage(brandId, url)` in `src/lib/image-gen.ts` (enforces same-brand `/generated/<brand>/<file>` or validated `data:image/*` / `/api/file?...` only).
4. **Adding new `MasterBrand` editable fields:** Update `LABEL`, `fieldType()`, and (if grouped) `MISSING_TARGET` in `src/lib/brand.ts` so `BrandKit`, `FieldEditor`, `GlobalSearch`, and `update_brand_field` all stay in sync automatically.
5. **Adding new Copilot tools:** Register the declaration + executor in `src/lib/brand-tools.ts`, add a status label to `TOOL_STATUS_LABEL` in `src/app/api/chat/route.ts`, and (if introducing a new `ClientAction`) handle it in `applyClientActions` inside `src/components/Dashboard.tsx`.
