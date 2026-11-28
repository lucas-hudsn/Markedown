# Markedown onboarding (first draft)

A web page where a voice guide takes a company from "here is our name" to one brand file that agents can read.

1. **Company.** You say or type the company name. The guide looks it up on the web (Tavily) and files it into the ChatGPT Business Hub taxonomy (21 sectors, 136 families, 848 categories).
2. **Documents.** From the sector it proposes the document types this kind of company needs, and asks about the ones it is unsure of: "Do you also need a technical drawing or a material certificate?" A manufacturer gets datasheets and delivery notes; a software firm gets order forms and release notes.
3. **Files.** You drop in PDFs. Code measures every font, size and colour. A local vision model only labels what each page is (offer, brand guideline, ...).
4. **Which one is right?** Where the files disagree, the guide asks an A/B question and says why it is asking. You answer by voice, text or click.
5. **Brand file.** Each answer becomes a confirmed token and a rule with a good and a bad example. The result is `master_brand.json` in the team's contract format, plus a fuller file with all the evidence.

Status: a working draft, built Sat 28 Nov 2026. See "What is checked and what is not" below.

## Run it

```bash
cd onboarding
npm install
cp .env.example .env.local   # then fill in the values below
npm run dev                  # http://localhost:3100
```

| Variable | Needed for | Without it |
|---|---|---|
| `SPARK_OLLAMA_URL` | The local models (Ollama on the DGX Spark, port 11434) | Nothing works past step 1 |
| `GRADIUM_API_KEY` | Realtime voice in and out | The guide uses the browser's own voice; you can type |
| `TAVILY_API_KEY` | Web research on the company name | Tavily's keyless mode, which has a small daily cap per network; after that the guide classifies from the name and what you tell it |
| `MASTER_BRAND_PATH` | Keeping `master_brand.json` up to date on disk, e.g. `../data/master_brand.json` | The file is only available as a download and through the API |

The page shows the state of all three in the top bar and on the start screen.

Try it without any documents: start, type a company name, then click **Use the example document**.

## The example

- [`data/examples/example-document.pdf`](data/examples/example-document.pdf): a two-page specimen for a fictitious company ("Mustermann Präzisionstechnik", HRB 00000). Page 1 is a brand guide, page 2 an offer. It holds two planted disagreements (the blue and the heading typeface) and one stray colour that must not become a question (a link in browser-default blue). The source is the `.html` file next to it; `npm run example:pdf` rebuilds the PDF.
- [`data/examples/example-master_brand.json`](data/examples/example-master_brand.json): what the app produced from it, in the team's `master_brand.json` format.
- [`data/examples/example-output.json`](data/examples/example-output.json): the full brand file from the same run, with evidence, scores, questions and rules.

`npm run example` regenerates both through the running server.

## What runs where

```
browser ── mic ──► Gradium speech-to-text (WebSocket, realtime) ─┐
        ◄─ voice ─ Gradium text-to-speech (WebSocket, realtime)  │  single-use tokens from /api/voice/token
                                                                  ▼
Next.js server on the laptop (localhost:3100)
  ├─ Tavily search ................. what does this company do?
  ├─ MuPDF (WebAssembly) ........... measures fonts, sizes, colours, filled shapes
  ├─ analyze.ts .................... evidence → tokens → A/B questions (ΔE00, shares, thresholds)
  ├─ local JSON store .............. .data/ (never committed)
  └─ Ollama on the DGX Spark
       ├─ qwen3.8:27b   sector, category, extra document suggestions
       ├─ qwen3.5:9b    understands a spoken answer (about 1 s)
       └─ qwen3-vl:8b   labels what a page is
```

**Code measures, models only label.** No model ever writes a colour or a font value. Every model call must answer inside a fixed JSON schema and gets no tools. Web text and page images are treated as untrusted data.

**Model inspector.** The panel on the right lists every model call: which model, how long, the prompt and the raw answer.

**What leaves the laptop:** the company name (to Tavily), your voice and the guide's sentences (to Gradium), and prompts to the Spark over your own network. Uploaded files stay in `.data/`.

## How a question is decided

`src/lib/analyze.ts` is a simplified version of BUILD_PLAN §5.

```
score(candidate) = D × Σ rows  A × P × role weight
  D  1.5 if the document names the value in writing, else 1.0
  A  0.9 for a page labelled "brand guideline", 0.4 for any other document
  P  share of the page (shape area, or estimated text area)
```

| Situation | Result |
|---|---|
| Two values hold 25 % or more each | question |
| The declared value is not the one used most | question |
| A rival holds 10 % or more and fewer than 3 files back the leader | question (our assumption: with thin evidence we cannot tell drift from intent) |
| A rival holds under 5 % from one source | accident: kept as evidence, never asked |
| Otherwise | derived; it stays unconfirmed until a human confirms it |

Colours merge below 2 ΔE00, count as near variants below 5, and compete only inside one hue family. Recency and noise are not scored yet.

## Output 1: `master_brand.json` (the team contract)

`GET /api/master-brand?sessionId=…` returns the result in the format the repo README defines under "Data Contract". Add `&download=1` for a file and `&strict=1` for the contract keys only. Set `MASTER_BRAND_PATH` to have the app rewrite the file on disk after every step; it is off by default so that a real company's data never lands in the shared repo folder by accident.

Every key of the contract is present. Where onboarding has no evidence the value is `null` or an empty list; no model fills a gap.

| Contract field | Filled from | In the example |
|---|---|---|
| `brand_id`, `identity.name` | the company name | `mustermann-prazisionstechnik` |
| `source_url` | the website, if one was entered | `null` |
| `visuals.colors.primary`, `secondary`, `accent`, `background` | the colour tokens (measured, or confirmed by an answer) | `#0050D8`, `null`, `#FFB000`, `#FFFFFF` |
| `visuals.colors.text_primary`, `text_secondary` | the most-used and second most-used dark text colour | `#1F2933`, `#5B6672` |
| `visuals.typography.heading_font`, `body_font` | the typeface tokens | `Helvetica Neue`, `Georgia` |
| `visuals.typography.scale.h1`, `body` | the largest heading size and the most common body size, in print points | `30pt`, `10.5pt` |
| `learned_preferences.presentation_rules` | the rules the owner confirmed in onboarding | 2 rules |
| `identity.tagline`, `mission`, `target_audience`, `tone_of_voice`, `keywords` | not extracted yet | `null` / `[]` |
| `visuals.colors.surface`, `typography.mono_font`, `scale.h2`, `assets.*`, `layout_preferences.*`, `visual_edit_rules` | not extracted yet | `null` / `[]` |

Two things to agree with the team:
- **Type sizes are in `pt`, not `rem`.** They are measured in print documents. They are valid CSS lengths, but the contract example uses `rem`.
- **One extra top-level key, `onboarding`.** It says how each value got there (`field_status`: `confirmed`, `measured`, `flexible`, `open_question`, `not_found`) and carries what the contract has no place for: the company summary, the sector, the document plan and the values the owner rejected (`avoid`). `?strict=1` leaves it out.

The contract describes onboarding as "website URL → master_brand.json". This draft works from uploaded PDFs and the company name, so logos, tagline, mission and tone of voice still need a website extraction step.

## Output 2: the full brand file

`GET /api/profile?sessionId=…` returns everything behind it. Object and field names follow BUILD_PLAN §4.

| Key | Holds |
|---|---|
| `brand` | name, slug, sector / family / category, research sources, `rule_set_version` |
| `document_plan` | the document types on the plan and whether an example was uploaded |
| `sources` | uploaded files with a label per page |
| `tokens` | DTCG-style paths (`color.primary`, `font.heading`) with `status`, `confidence`, `score_breakdown` |
| `rules`, `exemplars` | one rule per answered question, with a good and a bad example |
| `questions` | what was asked, why, and the answer (including what was heard) |
| `evidence` | one row per observation: file, page, role, salience, raw value, extractor |
| `gaps` | planned documents without an example, open questions, unconfirmed tokens |

## Files

```
data/chatgpt_business_taxonomy.json   the sector taxonomy
data/document-sets.json               sector → document types (typical / maybe); a first draft from template galleries
data/examples/                        example document and example output
src/lib/engine.ts                     the guide: script, steps, answers → rules
src/lib/analyze.ts                    evidence, scores, questions
src/lib/master-brand.ts               the team's master_brand.json contract
src/lib/profile.ts                    the full brand file
src/lib/measure.ts                    MuPDF extraction
src/lib/taxonomy.ts                   sector classification and document plan
src/lib/spark.ts, tavily.ts           clients for the local models and web research
src/lib/client/voice.ts               Gradium realtime voice in the browser, with fallbacks
src/app/api/*                         thin routes over engine.ts
src/components/*, src/app/page.tsx    the page
```

## What is checked and what is not

Checked on 28 Nov 2026:
- The whole flow in the browser with text input: company → plan → example upload → two A/B answers → brand file.
- All three models answer on the Spark over Tailscale; both example pages were labelled correctly.
- CIEDE2000 matches 11 reference pairs from Sharma et al. (`npm run check:color`).
- `npm run build` and `npm run typecheck` pass.
- `master_brand.json` has exactly the contract's keys in strict mode; the optional file output was written and read back.

Not checked yet:
- **Gradium voice.** The code follows Gradium's docs (token endpoint, STT and TTS WebSocket messages, semantic VAD on `step.vad[2].inactivity_prob > 0.5`), but there was no API key, so it has never run against the real service.
- **Tavily with a key.** The keyless daily cap was already used up on the hall network, so the search call has only been seen failing gracefully.
- Real company documents: only the specimen PDF has been measured.
- `master_brand.json` against the team's schema file or the generation engine: neither exists in the repo yet, so the format was matched by hand against the README.

## Known limits

- PDF only. No PPTX, DOCX, images or web pages yet.
- The plan names PyMuPDF. This draft uses MuPDF's own JavaScript build (same engine, also AGPL-3.0) because the laptop had no Python 3.11+. Check the licence before the repo ships as a product.
- English only. Gradium also speaks German (`GRADIUM_LANGUAGE=de`, voice "Jule"); the guide's sentences are not translated yet.
- One user, one session at a time; no login.
- `data/chatgpt_business_taxonomy.json` was extracted from chatgpt.com. Decide as a team whether it should stay in a public repo.
