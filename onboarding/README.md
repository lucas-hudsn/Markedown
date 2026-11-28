# Markedown onboarding (first draft)

A web page where a voice guide takes a company from "here is our name" to one brand file that agents can read.

1. **Company.** You say or type the company name. The guide looks it up on the web (Tavily) and files it into the ChatGPT Business Hub taxonomy (21 sectors, 136 families, 848 categories). The same research finds the company's own site and its brand pages (a brand kit, a press kit), and the guide reads those as its first sources.
2. **Files and pages.** You drop in PDFs, PowerPoint or Word files, or give it web pages (a brand portal, your homepage). Code measures every font, size and colour, and picks up the values a source states in writing. A local vision model only labels what each source is (offer, brand guideline, website ...). A PDF whose pages are pictures (a scan, an export as images) still gives its colours: they are counted in the pixels.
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
| `QUESTION_BUDGET` | How many A/B questions one onboarding may ask (default 10) | Ten |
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
  ├─ MuPDF (WebAssembly) ........... PDFs: fonts, sizes, colours, filled shapes, stroked lines, spot inks;
  │                                   pixel colours of picture-only pages
  ├─ office.ts ..................... PowerPoint and Word files: theme, slide masters, styles and the text set with them
  ├─ logo.ts ....................... logo candidates: a mark that repeats in a PDF, the image in a website's home link
  ├─ guide-rules.ts ................ a brand guide's text: sentences that direct something
  ├─ discover.ts ................... from one website address: brand guide, design system, press pages
  ├─ headless Chrome ............... web pages: computed fonts, colours, backgrounds, declared values,
  │                                   named CSS variables, @font-face, buttons, corner radii
  ├─ analyze.ts .................... evidence → tokens → A/B questions (ΔE00, shares, thresholds)
  ├─ local JSON store .............. .data/ (never committed)
  └─ Ollama on the DGX Spark
       ├─ qwen3.8:27b   sector, category, extra document suggestions
       ├─ qwen3.5:9b    understands a spoken answer (about 1 s)
       └─ gemma4:12b    labels what a page is (qwen3-vl:8b as fallback), says which crop is the logo,
                        and marks which sentences of a brand guide are rules
```

**Code measures, models only label.** No model ever writes a colour or a font value. Every model call must answer inside a fixed JSON schema and gets no tools. Web text and page images are treated as untrusted data.

**Finding the sources.** "Find my brand pages" takes one website address. It opens the homepage once, reads its links and its head, asks for `robots.txt`, probes sub-domains such as `brand.` and `styleguide.`, reads the sitemap, and tries a few paths (`/brand`, `/press` ...) only if a random address proves the site answers 404 for pages it does not have. At most 30 requests, four at a time, `robots.txt` respected, no cookies. The result is a list to tick; nothing is read before the owner says so. A page behind a login and a PDF are listed, greyed: a PDF is never downloaded by the app, the owner drops it in. Only the homepage's own links are followed, so a guide two clicks deep is not found.

**Logo.** Code finds and crops the candidates; the vision model is shown up to six crops and answers with a number, or "none". The crop, a vector copy where there is one, and the address of a web asset are stored. `assets.logo_light` is the mark for light backgrounds (a dark or coloured mark), `logo_dark` the one for dark backgrounds (a light mark); that reading of the two contract keys is ours. `favicon` is the icon the website names in its head. A logo is marked `picked_by_model` until a person has confirmed it; there is no confirm button yet.

**Rules a guide states in words.** Code cuts a brand guide's text into sentences and keeps those that direct something about the brand (English and German cue words); with fewer than two it stops and no model is called. The model then marks, per sentence number, whether it is a rule and what about. Code copies the sentence word for word. The owner confirms or drops each one in the page ("Rules your guide states"); only confirmed ones reach `learned_preferences`. Tone words, audience and keywords are read the same way from a guide's voice section and are marked `guide_text`.

**PowerPoint and Word.** Read from the file's XML with no extra dependency: theme colours and fonts, the fonts and sizes of slide masters and layouts, Word styles, and the text set with them. A stock Office theme is not taken for a brand's. There is no page image, so a `.pptx` is labelled a presentation by its format and a `.docx` is not labelled.

**Model inspector.** The panel on the right lists every model call: which model, how long, the prompt and the raw answer.

**Runaway guard.** Every model call has a cap on its answer length. On 28 Nov `qwen3-vl:8b` started emitting thousands of empty tokens under a JSON schema until the request timed out; a capped call fails in seconds instead, and the page labeller then asks the second vision model.

**`qwen3-vl` and thinking.** The `qwen3-vl` models ignore `think:false`: they think out of sight until the cap is used up and return nothing (160 tokens, empty answer). `spark.ts` therefore starts their answer with an empty thinking block, and they answer at once (10 tokens). This is the likely cause of the runaway above.

**Colour values in print notations.** Besides hex codes, a PDF's text is searched for CMYK ("C100 M70 Y0 K0", "CMYK 0/18/100/0"), RGB, Pantone, RAL, HKS and NCS values. The values a guide stacks under one swatch are read as one colour. A colour with no hex code is taken from its RGB values, else from its CMYK values (converted by MuPDF), else from the swatch drawn beside a Pantone or RAL name. Each written value is compared with the swatch beside it; more than 3 ΔE00 apart is reported in `source_notes`. A component out of range ("Y193") is a typo and is skipped.

**Colours in a PDF are converted by MuPDF.** A print PDF states colours as CMYK, through an ICC profile, or as a spot ink with one number, the tint. Each shape's colour is painted through MuPDF's own draw device and read back as sRGB, so a spot colour at 100 % is its real colour and not white. The ink's name ("PANTONE 1505 C") is kept on the evidence row.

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
| A rival holds 10 % or more and fewer than 3 independent sources back the leader (pages of one website are one source) | question (our assumption: with thin evidence we cannot tell drift from intent) |
| A rival holds 10 % or more and no source uses both values | question: the sources disagree with each other, and one long document (a contract set in Arial) must not outvote the rest unasked |
| A rival holds under 5 % from one source | accident: kept as evidence, never asked |
| Otherwise | derived; it stays unconfirmed until a human confirms it |

**Which questions are asked.** Each question gets a priority: how much the role matters (primary colour 1, heading face 0.9, text 0.7 ... a named extra 0.1) × how undecided the evidence is (entropy of the two shares; at least 0.5 when a declared value is not the one in use) × how visible the difference is (colours: ΔE00 / 20, capped at 1). Questions are asked in that order. Below 0.1, or beyond the budget (`QUESTION_BUDGET`, default 10; 2 suits a short demo), a question is parked: the leading value is kept, stays unconfirmed, and is listed under `onboarding.parked_questions`. "Ask me" in the page brings a parked question back. The weights are our first guess.

**Looks right.** The page shows a sample slide drawn from the current values (step 6). One button confirms every value nothing in the sources contradicts, and the logo. Values with an open or parked question are left out: a batch click must not swallow a conflict. A colour question shows the same slide twice, once per option, with a dashed ring around what differs. When a brand typeface is not installed on the computer, the slide uses a stand-in of the same kind and says so.

**Design or drift?** A second value that is seen only where the leader is seen too (a tint next to its base colour, muted text beside body text, a display face beside the text face on the same page) is part of the design: it is kept as a candidate and no question is asked. A second colour of the same hue that is 10 ΔE00 or more away becomes a token of its own (`color.primary-light`). A value that turns up in a different source than the leader is drift, and is asked.

**Which colour is the primary?** In this order: the role written next to the value in a source ("Signal Blue (primary)"); a hint from the company's website, which is a name in its stylesheet (`--primary`, `--brand`) that the page really paints with, or the fill of its main button; else the colour with the most weight. A hint names a role and adds no weight. Variables of CSS frameworks (`--bs-*`, `--tw-*`, `--wp-*` ...) and their default values are ignored, and so is the stylesheet of a brand guide's own page.

**Ink and paper are not always grey.** A very dark or very light colour with a little hue (navy text, a cream page) and a slate grey that only ever sets text count as neutrals, unless the brand names them as brand colours. A grey the guide calls primary ("Black (primary)") is the primary. When the large backgrounds in the sources are dark, the roles turn round: light text, dark background, and the tokens carry `context: "screen-dark"`.

Colours merge below 2 ΔE00, count as near variants below 5, and compete only inside one hue family. Two declared colours are never rivals: a declared palette keeps its names (`color.primary`, `color.medium-blue`, `color.accent` ...). A typeface seen under a shorter name ("Diatype") counts for the declared name that contains it ("ABC Diatype"). When two typefaces are both declared for one role, the question says so and "both" keeps them. Recency is not scored yet.

## Output 1: `master_brand.json` (the team contract)

`GET /api/master-brand?sessionId=…` returns the result in the format the repo README defines under "Data Contract". Add `&download=1` for a file and `&strict=1` for the contract keys only. Set `MASTER_BRAND_PATH` to have the app rewrite the file on disk after every step; it is off by default so that a real company's data never lands in the shared repo folder by accident.

Every key of the contract is present. Where onboarding has no evidence the value is `null` or an empty list; no model fills a gap.

Four colour fields are never left for a reader to fill with a stock colour. Where the sources give none, a fixed rule builds the value from the brand's own colours, the field is marked `derived`, and `onboarding.derived` states the rule: no secondary or accent repeats the primary, no surface repeats the background, no second text colour is the text colour mixed towards the background at 4.5:1 or more.

| Contract field | Filled from | In the example |
|---|---|---|
| `brand_id`, `identity.name` | the company name | `mustermann-prazisionstechnik` |
| `source_url` | the website, if one was entered | `null` |
| `visuals.colors.primary`, `secondary`, `accent` | the colour tokens (declared, measured, or confirmed by an answer). Without a named secondary, the declared colour listed right after the primary is used and marked `palette_order`; without any, the primary is repeated and marked `derived` | `#0050D8`, `#0050D8` (derived), `#FFB000` |
| `visuals.colors.background`, `surface` | declared as such, else the light neutrals that cover the most area. Without a second light neutral the surface repeats the background (`derived`) | `#FFFFFF`, `#FFFFFF` (derived) |
| `visuals.colors.text_primary`, `text_secondary` | the dark text colour, and the next most-used one (0.5 % of the text evidence or more, and not a value the owner rejected). Without one: the text colour mixed towards the background (`derived`) | `#1F2933`, `#5B6672` |
| `visuals.typography.heading_font`, `body_font` | the typeface tokens. When a declared type scale sets Heading 1 in another declared face, `heading_font` is that face, so that it matches `scale.h1`; an A/B answer by the owner wins | `Helvetica Neue`, `Georgia` |
| `visuals.typography.scale.h1`, `h2`, `body` | a type scale a brand guide states ("Heading 1 · 52/55"). A level it does not state is measured, all in one unit: the largest size headings are set in (10 characters or more, so a specimen "Aa" does not count), the most used heading size below it, the most common body size. The measured `h2` is an estimate: the example's real second level is 14pt | `30pt`, `15pt`, `10.5pt` |
| `identity.mission` | the sentence a source states under "Mission", word for word | `null` |
| `identity.tagline` | a stated tagline, else the largest headline on the company's website | `null` |
| `learned_preferences.presentation_rules` | the rules the owner confirmed in onboarding | 2 rules |
| `identity.target_audience`, `tone_of_voice`, `keywords` | not extracted yet | `null` / `[]` |
| `visuals.colors.text_secondary` (again) | if the website names a muted text colour (`--muted-foreground`) and uses it, that one, marked `css_variable` | |
| `typography.mono_font` | the website's `--font-mono` (or similar), unless it is a system stack; marked `css_variable` | `null` |
| `layout_preferences.border_radius` | the website's `--radius`, marked `css_variable`; else the corner radius most of its boxes have, marked `measured` | `null` |
| `assets.logo_light`, `logo_dark`, `favicon` | the logo found in the sources (see "Logo" above), marked `picked_by_model`; the website's icon | a crop of the example's mark, `null`, `null` |
| `identity.target_audience`, `tone_of_voice`, `keywords` (again) | words copied from a brand guide's voice section, marked `guide_text` | `null` / `[]` |
| `learned_preferences.presentation_rules` (again) | plus the rules from a guide's text that the owner confirmed | |
| `layout_preferences.style_archetype`, `density`, `assets.hero_images`, `visual_edit_rules` | not extracted yet | `null` / `[]` |

The generation engine's loader (`src/models/brand.py` on the `mvp/agentic-presentation-generator` branch) accepts `null`, extra keys and `pt` sizes, and reads the `onboarding` extension. It replaces every `null` with its own default (for example `#3B82F6` for a missing secondary colour), so a gap here shows up there as a colour or font that is not the brand's. The four colour fields above no longer reach it as `null`. Fonts, tone of voice, audience, keywords and layout still do: the loader should read `field_status` and keep its own defaults apart from brand values. `onboarding.open_questions` must stay a number for it; the details are in `open_question_details`.

Two things to agree with the team:
- **Type sizes carry the unit of their source,** `px` from web pages and `pt` from PDFs. Both are valid CSS lengths, but the contract example uses `rem`.
- **One extra top-level key, `onboarding`.** It says how each value got there (`field_status`: `confirmed`, `declared`, `measured`, `picked_by_model`, `guide_text`, `css_variable`, `derived`, `website_headline`, `palette_order`, `flexible`, `open_question`, `not_found`) and carries what the contract has no place for: the full named palette, a declared type scale with full family names, the three contract levels with face, weight and line height (`typography_roles`), the rule behind each derived value (`derived`), the text colours to use on top of the brand colours with their contrast (`companions`, WCAG 2.2, computed and never copied), the line colour, the shape of boxes and buttons on the website (`shape`), the typefaces the website ships (`web_fonts`) and its dark colour set (`dark`), what a guide prints for a colour besides its hex code (`palette[].print`: Pantone, CMYK, RGB, RAL, the spot ink of a print file) and the places where a guide contradicts itself (`source_notes`), the vision, the company summary, the sector, the document plan and the values the owner rejected (`avoid`). `?strict=1` leaves it out.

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

### The richer format: `?v=2`

`GET /api/master-brand?sessionId=…&v=2` returns the same contract keys, never `null` where a fixed rule can fill them, plus a token tree in DTCG 2025.10 form (brand colours and ramps, roles, component tokens for slides, documents, tables, buttons, cards and charts), modes (light and dark, screen and print), fonts, assets, voice, rules and a quality score. Every token says how it got there. The schema is `research/spark/schema/master_brand.v2.schema.json`; `&compact=1` leaves out evidence lists and ramps. A telli export is about 105 kB (85 kB compact): a reader that puts the brand file into a prompt must leave `tokens` out. Radius, archetype and density that onboarding did not find take the generation engine's own defaults there and are marked `defaulted`.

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

Checked later on 28 Nov, on the DGX Spark itself (Linux, Playwright's Chromium as `CHROME_PATH`):
- Fill colours on two print PDFs: a spot orange that read `#FFFFFF` now reads `#FF6A00`; a CMYK green that read `#33FF33` now reads `#09B26A`. The example document measures the same colours as before.
- `qwen3-vl:8b` through `spark.ts` with a page image and a schema: a valid answer in 8 to 11 tokens, where it returned nothing before.
- The example flow end to end, and three PDFs dropped at once in the browser: all three were measured.
- A decision survives a second analysis by its values: same path, moved path, and a path that now belongs to another colour (a script, not a browser run).

Checked on 28 Nov for the second batch (same machine):
- CSS variables, buttons and radii on six live sites; the primary is the button colour on two sites where it was the largest area before.
- Print notations on five brand guides; two real guides contradict themselves and are reported.
- PowerPoint and Word: 166 planted and hostile checks pass; a real university template gives its two brand colours and typefaces.
- Logo: the right mark on 19 of 22 PDFs and 5 of 5 websites in the module's own test (its prompt was tuned on those files, so expect less elsewhere); one crop checked by eye in the app.
- Guide rules: all four rules an audit found missing for telli now come out; an offer page and a homepage give none.
- Source finding on six live sites in the module's own test: a guide-grade source on 5 of 6 (three of them openable without a login), a press page on 5 of 6. In the browser for telli: three pages found, ticked, read, and the sample slide drawn from them.
- The v2 format: 15 of 15 sessions and constructed cases validate against the schema in the module's test; a live telli export through the route validates too.
- Third batch: with a budget of one, the example's second question is parked and comes back with "Ask me" (script); "Looks right" in the browser confirmed four values and the logo and left the two open questions alone; the sample slide renders in the proof card and in the colour question.
- The "Rules your guide states" card in the browser: three candidates from the example, "Confirm all", three confirmed; dropping one rule was done through the route from a script.

Not checked yet:
- **The stored example outputs are older than this code.** `data/examples/` and `local-examples/telli/output/` were generated before two lines of work were merged (28 Nov, evening). Regenerate them with `npm run example` and `npm run example:local`.
- **Voice in the browser with a real microphone.** The round trip above ran from a script, and the mic button was checked only for its states on the page. Nobody has yet spoken to the page: microphone capture, echo while the guide talks, and turn-taking in a noisy hall are untested.
- Real offers and invoices: the real documents measured so far are two legal PDFs, one slide deck and one picture-only booklet.
- Pixel colours on a real scan from paper: the picture-only PDF tested was a digital export. Paper, lighting and JPEG noise will blur the peaks.
- Own-site detection for a company whose name is a common word or whose domain is not its name.
- Nothing has yet rendered a document from a design system file, so the formats are untested as layouts.
- Web pages behind a login, and pages that only render after a click.
- `master_brand.json` in the generation engine: the field types were matched by reading its loader code; the loader itself was not run on these files.

## Known limits

- PDFs, PowerPoint, Word and web pages. No image files yet. Reading a web page needs Chrome on the machine that runs the server.
- A picture-only PDF gives colours, not typefaces, and only its flat colours: brand colours that appear only inside a photo, an illustration or a gradient are not picked up. The first 16 pages of a PDF are measured.
- In an office file, gradients, pictures, charts, SmartArt and table styles are not read; tints and shades of theme colours are approximate.
- A logo that exists only as live text, or sits inside one flattened cover picture, is not found.
- A rule without a directive word ("we pair X with Y") is missed.
- A web page is measured as it loads at 1440 px wide, with any cookie banner still on it.
- An A/B question cannot express "this typeface for the main headline, that one for the rest"; "both" keeps both without a rule.
- The plan names PyMuPDF. This draft uses MuPDF's own JavaScript build (same engine, also AGPL-3.0) because the laptop had no Python 3.11+. Check the licence before the repo ships as a product.
- English only. Gradium also speaks German (`GRADIUM_LANGUAGE=de`, voice "Jule"); the guide's sentences are not translated yet.
- One user, one session at a time; no login.
- `data/chatgpt_business_taxonomy.json` was extracted from chatgpt.com. Decide as a team whether it should stay in a public repo.
