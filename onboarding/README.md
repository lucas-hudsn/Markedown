# Markedown onboarding (first draft)

A web page where a voice guide takes a company from "here is our name" to one brand file that agents can read.

1. **Company.** You say or type the company name. The guide looks it up on the web (Tavily) and files it into the ChatGPT Business Hub taxonomy (21 sectors, 136 families, 848 categories). The same research finds the company's own site and its brand pages (a brand kit, a press kit), and the guide reads those as its first sources.
2. **Files and pages.** You drop in PDFs or give it web pages (a brand portal, your homepage). Code measures every font, size and colour, and picks up the values a source states in writing. A local vision model only labels what each source is (offer, brand guideline, website ...). A PDF whose pages are pictures (a scan, an export as images) still gives its colours: they are counted in the pixels.
3. **Documents.** After the upload the guide knows what you already have. It says which documents it recognised, proposes the other types a company in your sector needs, and asks about the ones it is unsure of: "Is that everything, or do you also need a technical drawing or a quality plan?" A manufacturer gets datasheets and delivery notes; a software firm gets order forms and release notes.
4. **Which one is right?** Where the files disagree, the guide asks an A/B question and says why it is asking. You answer by voice, text or click.
5. **Brand file.** Each answer becomes a confirmed token and a rule with a good and a bad example. The result is `master_brand.json` in the team's contract format, plus a fuller file with all the evidence.
6. **Design systems.** One JSON file per document on the plan (offer, pitch deck, SaaS agreement ...): its format and blocks, with every colour, typeface and size taken from the brand.

Status: a working draft, built Sat 28 Nov 2026. See "What is checked and what is not" below.

Besides PDFs it now reads live web pages, so a company with a brand portal can onboard from two links.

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
| `DESIGN_SYSTEMS_PATH` | Where the design system files go, in `<brand_id>/` | `.data/design-systems` |
| `CHROME_PATH` | Reading web pages, if Chrome is not in the usual place | The usual macOS and Linux paths are tried |
| `EXAMPLE_SET` | An example set for a real brand, e.g. `telli` (see below) | The built-in specimen is the example |
| `READ_COMPANY_WEB` | Set to `0` to stop the guide from reading the company's own site after the web research | The guide reads the front page and up to two brand pages |

The page shows the state of all three in the top bar and on the start screen.

Try it without any documents: start, say or type a company name, then click **Use the example document**.

Rehearse a demo from the terminal, with your own files: `npm run try -- "telli" booklet.pdf deck.pdf` (add `--website <url>` to name the site yourself). It runs the same steps through the running server and prints what the guide says, how each source was labelled and the values it settled on.

### Talking to the guide

Voice is the main way in. With "Talk with the guide" on (the default), the first click on Start also turns the microphone on, and it stays on:

- You just talk. The guide answers when you stop; there is nothing to press to send. The end of your turn comes from Gradium's turn detection.
- One mic button does the rest: press it while the guide speaks to interrupt, press it while it listens to mute, press it again to unmute.
- While the guide speaks or thinks, the microphone sends silence, so it does not hear itself.
- "Type instead" opens a text field. It also appears by itself if the microphone is blocked.

## The example

- [`data/examples/example-document.pdf`](data/examples/example-document.pdf): a two-page specimen for a fictitious company ("Mustermann Präzisionstechnik", HRB 00000). Page 1 is a brand guide, page 2 an offer. It holds two planted disagreements (the blue and the heading typeface) and one stray colour that must not become a question (a link in browser-default blue). The source is the `.html` file next to it; `npm run example:pdf` rebuilds the PDF.
- [`data/examples/example-master_brand.json`](data/examples/example-master_brand.json): what the app produced from it, in the team's `master_brand.json` format.
- [`data/examples/example-output.json`](data/examples/example-output.json): the full brand file from the same run, with evidence, scores, questions and rules.

`npm run example` regenerates both through the running server.

### A real brand as the example: telli

`local-examples/<name>/` holds an example set for a real company. The manifest and the generated output are in the repo. Files downloaded from the company's own site go into `documents/`, which is gitignored, so they stay local unless you add one on purpose with `git add -f`. [`local-examples/telli/`](local-examples/telli/) is the first set: the five PDFs its example and demo read are committed, and its README says where each comes from.

A set is a folder with an `example.json`:

```json
{
  "name": "telli",
  "company": { "name": "telli", "website": "https://www.telli.com" },
  "sources": [
    { "url": "https://brand.telli.com/colors" },
    { "url": "https://www.telli.com/" },
    { "file": "documents/terms-of-service.pdf" }
  ]
}
```

With `EXAMPLE_SET=telli` in `.env.local`, the start of the flow offers "Try it with telli" and the upload step offers "Use the telli example", which reads every source in one go. A source that is missing is reported and skipped. `npm run example:local` runs the whole set through the server and writes `master_brand.json` and the full brand file to `local-examples/telli/output/`.

## What runs where

```
browser ── mic ──► Gradium speech-to-text (WebSocket, realtime) ─┐
        ◄─ voice ─ Gradium text-to-speech (WebSocket, realtime)  │  single-use tokens from /api/voice/token
                                                                  ▼
Next.js server on the laptop (localhost:3100)
  ├─ Tavily search ................. what does this company do? where are its own site and brand pages?
  ├─ MuPDF (WebAssembly) ........... PDFs: fonts, sizes, colours, filled shapes; pixel colours of picture-only pages
  ├─ headless Chrome ............... web pages: computed fonts, colours, backgrounds, declared values
  ├─ analyze.ts .................... evidence → tokens → A/B questions (ΔE00, shares, thresholds)
  ├─ local JSON store .............. .data/ (never committed)
  └─ Ollama on the DGX Spark
       ├─ qwen3.8:27b   sector, category, extra document suggestions
       ├─ qwen3.5:9b    understands a spoken answer (about 1 s)
       └─ gemma4:12b    labels what a page is (qwen3-vl:8b as fallback)
```

**Code measures, models only label.** No model ever writes a colour or a font value. Every model call must answer inside a fixed JSON schema and gets no tools. Web text and page images are treated as untrusted data.

**Model inspector.** The panel on the right lists every model call: which model, how long, the prompt and the raw answer.

**Runaway guard.** Every model call has a cap on its answer length. On 28 Nov `qwen3-vl:8b` started emitting thousands of empty tokens under a JSON schema until the request timed out; a capped call fails in seconds instead, and the page labeller then asks the second vision model.

**Web pages** are opened once in a headless Chrome on this machine. A script in the page reads the computed style of every visible piece of text and every background, and the hex codes the page states with the name next to them. Only public http(s) addresses are accepted. Cookie banners are left alone: nothing is clicked.

**The company's own pages.** After the company search the guide opens up to three pages by itself: the company's front page and up to two brand pages that a second Tavily search, restricted to that domain, returns (a page counts only if its address or title says brand kit, press kit, style guide or similar). The site is the one you typed. If you typed none, it is a search result on a domain named like the company ("telli" → telli.com) whose title carries the name, and the guide says which site it took. Pages about the company on other sites are never read as sources. `READ_COMPANY_WEB=0` switches this off.

**Picture-only PDFs.** A page with no text and no shapes is a picture. Its colours are counted in the pixels: a flat colour (a background, a card, a solid block) is a sharp peak in the histogram, a photo or a painted gradient is not and is left out; the text colour is the most common dark grey. These rows are marked `extractor: "pixels"` and `approx: true`. Typefaces cannot be read from a picture, and the guide says so.

**The same document twice.** Two files with the same page count and format whose first pages look alike (an 8 × 8 brightness grid per page) are one source. The second upload is not counted again; if it is the one with real text, it takes the other's place.

**What code tells the labelling model.** For a PDF page the model is told the page count, the format (portrait, landscape, 16:9 slides) and the first line of text, and the list of types leaves out what cannot be: a PDF file is not a website page, and a document of more than two pages is not a one-pager. PDFs can also be labelled "company brochure"; showing one puts it on the document plan.

**What leaves the laptop:** the company name (to Tavily, in up to three searches), your voice and the guide's sentences (to Gradium), page requests to the sites you name and to the company's own site that the web research found, and prompts to the Spark over your own network. Uploaded files stay in `.data/`.

## How a question is decided

`src/lib/analyze.ts` is a simplified version of BUILD_PLAN §5.

```
score(candidate) = D × Σ rows  A × P × role weight
  D  1.5 if a source names the value in writing, else 1.0
  A  0.9 for a source labelled "brand guideline", 0.5 for a website, 0.4 for any other document
  P  share of the page (shape area, or estimated text area)
  N  noise: 0.8 for a brand guide's own styling that it never names (a portal's UI font)
```

A source counts once however many pages it has.

| Situation | Result |
|---|---|
| Two values hold 25 % or more each | question |
| The declared value is not the one used most | question |
| A rival holds 10 % or more and fewer than 3 files back the leader | question (our assumption: with thin evidence we cannot tell drift from intent) |
| A rival holds 10 % or more and no source uses both values | question: the sources disagree with each other, and one long document (a contract set in Arial) must not outvote the rest unasked |
| A rival holds under 5 % from one source | accident: kept as evidence, never asked |
| Otherwise | derived; it stays unconfirmed until a human confirms it |

Colours merge below 2 ΔE00, count as near variants below 5, and compete only inside one hue family. Two declared colours are never rivals: a declared palette keeps its names (`color.primary`, `color.medium-blue`, `color.accent` ...). A typeface seen under a shorter name ("Diatype") counts for the declared name that contains it ("ABC Diatype"). When two typefaces are both declared for one role, the question says so and "both" keeps them. Recency is not scored yet.

## Output 1: `master_brand.json` (the team contract)

`GET /api/master-brand?sessionId=…` returns the result in the format the repo README defines under "Data Contract". Add `&download=1` for a file and `&strict=1` for the contract keys only. Set `MASTER_BRAND_PATH` to have the app rewrite the file on disk after every step; it is off by default so that a real company's data never lands in the shared repo folder by accident.

Every key of the contract is present. Where onboarding has no evidence the value is `null` or an empty list; no model fills a gap.

| Contract field | Filled from | In the example |
|---|---|---|
| `brand_id`, `identity.name` | the company name | `mustermann-prazisionstechnik` |
| `source_url` | the website, if one was entered | `null` |
| `visuals.colors.primary`, `secondary`, `accent` | the colour tokens (declared, measured, or confirmed by an answer). Without a named secondary, the declared colour listed right after the primary is used and marked `palette_order` | `#0050D8`, `null`, `#FFB000` |
| `visuals.colors.background`, `surface` | declared as such, else the light neutrals that cover the most area | `#FFFFFF`, `null` |
| `visuals.colors.text_primary`, `text_secondary` | the dark text colour, and the next most-used one | `#1F2933`, `#5B6672` |
| `visuals.typography.heading_font`, `body_font` | the typeface tokens | `Helvetica Neue`, `Georgia` |
| `visuals.typography.scale.h1`, `h2`, `body` | a type scale a brand guide states ("Heading 1 · 52/55"), else the largest heading and most common body size measured | `30pt`, `null`, `10.5pt` |
| `identity.mission` | the sentence a source states under "Mission", word for word | `null` |
| `identity.tagline` | a stated tagline, else the largest headline on the company's website | `null` |
| `learned_preferences.presentation_rules` | the rules the owner confirmed in onboarding | 2 rules |
| `identity.target_audience`, `tone_of_voice`, `keywords` | not extracted yet | `null` / `[]` |
| `typography.mono_font`, `assets.*`, `layout_preferences.*`, `visual_edit_rules` | not extracted yet | `null` / `[]` |

The generation engine's loader (`src/models/brand.py` on the `mvp/agentic-presentation-generator` branch) accepts `null`, extra keys and `pt` sizes, and reads the `onboarding` extension. It replaces every `null` with its own default (for example `#3B82F6` for a missing secondary colour), so a gap here shows up there as a colour or font that is not the brand's. `onboarding.open_questions` must stay a number for it; the details are in `open_question_details`.

Two things to agree with the team:
- **Type sizes carry the unit of their source,** `px` from web pages and `pt` from PDFs. Both are valid CSS lengths, but the contract example uses `rem`.
- **One extra top-level key, `onboarding`.** It says how each value got there (`field_status`: `confirmed`, `declared`, `measured`, `website_headline`, `palette_order`, `flexible`, `open_question`, `not_found`) and carries what the contract has no place for: the full named palette, a declared type scale, the vision, the company summary, the sector, the document plan and the values the owner rejected (`avoid`). `?strict=1` leaves it out.

The contract describes onboarding as "website URL → master_brand.json". Web pages are now a source, so colours, typefaces, type scale, mission and a tagline come from the URL. Logos, tone of voice, target audience and keywords are still not extracted.

## Output 3: one design system per document

`master_brand.json` says what the brand is. A design system file says how one kind of document is built from it. Every document on the plan gets one, so a company with ten planned documents gets eleven files: ten design systems and an `index.json`.

- On disk: `<DESIGN_SYSTEMS_PATH>/<brand_id>/<document-id>.json`, rewritten after every step.
- By API: `GET /api/design-systems?sessionId=…` (index), `&doc=<id>` (one document), `&all=1` (everything in one JSON); add `&download=1` for a file.
- On the page: the "Design systems" card lists them, shows type and blocks for each, and downloads them.

What one file holds:

| Key | Holds | Where it comes from |
|---|---|---|
| `document` | id, label, format (`archetype`), medium, page size and margins | `data/document-archetypes.json` |
| `colors` | text, background, surface, primary, secondary, accent, each with its token and status; `on-primary` and `on-accent` | the brand's tokens; the two "on" colours are whichever of background, white or text reads best, computed |
| `typography.roles` | title, h1, h2, lead, body, small, caption: font, size, weight, line height, and the source of each size | the brand's own type scale kept in proportion (telli's "Heading 1 · 52/55" becomes a 91 px title on a slide with a 28 px body), capped for the format; a format default where the brand states no scale |
| `blocks` | the parts of the document (letterhead, items table, cover, title slide ...), each with its resolved type and colours and the contrast of every text-on-fill pair (WCAG 2.2) | format from the catalogue, values from the brand |
| `rules` | the brand's confirmed rules, the values to avoid, and the format's own conventions (kept apart: they are not brand rules) | onboarding answers; the catalogue |
| `examples` | uploaded sources of this document type, what was measured in them, and where they drift from the brand | measured |
| `status` | `ready`, open questions that touch this document, counts of confirmed / declared / assumed values, notes | computed |
| `css_variables` | `--brand-*` (the engine's names) and `--doc-size-*` | computed |

The format catalogue has 12 archetypes (letter, agreement, report, one-pager, slides, social, email, small print, form, list, large format, on-screen document). A document type is matched to one by its name; all 116 types in `data/document-sets.json` match. For a type the user adds that matches nothing, the fast model on the Spark picks a format from the list. No model writes a colour, a typeface or a size.

Page sizes, margins and the blocks of each format are conventions from the catalogue, not measurements of the brand. A divider line that would not show on the page (a surface colour equal to the background) is replaced by a tint of the text colour and marked as computed.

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
data/document-archetypes.json         the 12 formats a document can take: page, blocks, size limits
data/examples/                        example document and example output
local-examples/                       example sets for real brands (downloaded documents stay local)
scripts/                              run the examples, check the colour maths, check the voice round trip
src/lib/engine.ts                     the guide: script, steps, answers → rules
src/lib/analyze.ts                    evidence, scores, questions
src/lib/master-brand.ts               the team's master_brand.json contract
src/lib/design-system.ts              one design system per planned document
src/lib/type-scale.ts                 reading a type scale a brand guide states
src/lib/profile.ts                    the full brand file
src/lib/measure.ts                    MuPDF extraction, and finding the values a source states in writing
src/lib/webpage.ts                    web pages through headless Chrome
src/lib/taxonomy.ts                   sector classification and document plan
src/lib/spark.ts, tavily.ts           clients for the local models and web research
src/lib/client/voice.ts               Gradium realtime voice in the browser, with fallbacks
src/app/api/*                         thin routes over engine.ts
src/components/*, src/app/page.tsx    the page
```

## What is checked and what is not

Checked on 28 Nov 2026:
- The whole flow in the browser with text input: company → plan → example upload → two A/B answers → brand file.
- The same flow on a real brand: 4 live web pages and 2 real PDFs, three questions, answered by typed free text.
- The models answer on the Spark over Tailscale; all example sources were labelled correctly.
- **Gradium, at protocol level** (`npm run check:voice`): text-to-speech over WebSocket returned audio; the same sentence fed into speech-to-text came back word for word, and the end-of-turn signal fired at the end of the sentence.
- **Tavily with a key:** search and site extraction returned sources for the example company.
- **Name only, two picture-only PDFs** (`npm run try -- "telli" <booklet> <booklet, second export>`): Tavily found telli.com and its brand-kit page, the guide read 4 declared values there, labelled the 16-page booklet a company brochure, counted its background, card and text colours in the pixels (they match the declared off-white and brand black), and recognised the second file as the same document. No question was needed. About 27 s in total.
- The page shows a picture-only file and a page found by the web research as such.
- **The same run plus one legal PDF** (`... terms.pdf --answers A,B`): two questions, the text colour (declared Brand black against the PDF's pure black) and the body typeface (the PDF's Arial against the website's Diatype).
- CIEDE2000 matches 11 reference pairs from Sharma et al. (`npm run check:color`).
- `npm run build` and `npm run typecheck` pass.
- `master_brand.json` has exactly the contract's keys in strict mode; the optional file output was written and read back.
- Design systems: 10 files for telli and 11 for the specimen were generated, written to disk and opened on the page; every text-on-fill pair in them passes its contrast check.

Not checked yet:
- **Voice in the browser with a real microphone.** The round trip above ran from a script, and the mic button was checked only for its states on the page. Nobody has yet spoken to the page: microphone capture, echo while the guide talks, and turn-taking in a noisy hall are untested.
- Real offers and invoices: the real documents measured so far are two legal PDFs, one slide deck and one picture-only booklet.
- Pixel colours on a real scan from paper: the picture-only PDF tested was a digital export. Paper, lighting and JPEG noise will blur the peaks.
- Own-site detection for a company whose name is a common word or whose domain is not its name.
- Nothing has yet rendered a document from a design system file, so the formats are untested as layouts.
- Web pages behind a login, and pages that only render after a click.
- `master_brand.json` in the generation engine: the field types were matched by reading its loader code; the loader itself was not run on these files.

## Known limits

- PDFs and web pages. No PPTX, DOCX or images yet. Reading a web page needs Chrome on the machine that runs the server.
- A picture-only PDF gives colours, not typefaces, and only its flat colours: brand colours that appear only inside a photo, an illustration or a gradient are not picked up. The first 16 pages of a PDF are measured.
- A web page is measured as it loads at 1440 px wide, with any cookie banner still on it.
- An A/B question cannot express "this typeface for the main headline, that one for the rest"; "both" keeps both without a rule.
- The plan names PyMuPDF. This draft uses MuPDF's own JavaScript build (same engine, also AGPL-3.0) because the laptop had no Python 3.11+. Check the licence before the repo ships as a product.
- English only. Gradium also speaks German (`GRADIUM_LANGUAGE=de`, voice "Jule"); the guide's sentences are not translated yet.
- One user, one session at a time; no login.
- `data/chatgpt_business_taxonomy.json` was extracted from chatgpt.com. Decide as a team whether it should stay in a public repo.
