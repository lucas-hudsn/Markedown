# Markedown onboarding (first draft)

A web page where a voice guide takes a company from "here is our name" to one brand file that agents can read.

1. **Company.** You say or type the company name. The guide looks it up on the web (Tavily) and files it into the ChatGPT Business Hub taxonomy (21 sectors, 136 families, 848 categories). The same research finds the company's own site and its brand pages (a brand kit, a press kit), and the guide reads those as its first sources.
2. **Files and pages.** You drop in PDFs, PowerPoint or Word files, or type web addresses into one list (a brand portal, your homepage, and your Instagram profile as `@name`). Code measures every font, size and colour, and picks up the values a source states in writing. A local vision model only labels what each source is (offer, brand guideline, website ...). A PDF whose pages are pictures (a scan, an export as images) still gives its colours: they are counted in the pixels. With nothing at hand you press "Continue without files" and still get a brand file; it says what was not found.
3. **Documents.** After the upload the guide knows what you already have. It says which documents it recognised, proposes the other types a company in your sector needs, and asks about the ones it is unsure of: "Is that everything, or do you also need a technical drawing or a quality plan?" A manufacturer gets datasheets and delivery notes; a software firm gets order forms and release notes.
4. **Which one is right?** Where the files disagree, the guide asks an A/B question and says why it is asking. You answer by voice, text or click.
5. **Brand file.** Each answer becomes a confirmed token and a rule with a good and a bad example. Sentences a brand guide states as rules are listed for you to decide: Not a rule, Unsure or Confirm. The result is `master_brand.json` in the team's contract format, plus a fuller file with all the evidence.
6. **Design systems.** One JSON file per document on the plan (offer, pitch deck, SaaS agreement ...): its format and blocks, with every colour, typeface and size taken from the brand. Click a part of a document's picture to give that document another value your sources show.

The cards on the page carry their own numbers, and this README uses them from here on: 1 "Your company", 2 "Your files and pages", 3 "Documents you need", 4 "Which one is right?", 5 "Rules your guide states", 6 "Design systems", 7 "Does this look like you?" (the sample slide), 8 "Your brand file".

Status: a working draft, built Sat 28 Nov 2026 and extended on Sun 29 Nov (branch `onboarding-v3`). See "What is checked and what is not" below.

Besides PDFs it now reads live web pages, so a company with a brand portal can onboard from two links.

## Run it

```bash
docker compose up -d clickhouse   # in the repo root: the session store, on localhost:8123
cd onboarding
npm install
cp .env.example .env.local   # then fill in the values below
npm run dev                  # http://localhost:3100 (PORT=3111 npm run dev for another port)
```

**The session store is ClickHouse.** Sessions, uploaded files, page thumbnails, measurements, logo crops, the conversation and every model call are kept in ClickHouse (`src/lib/store.ts`, `src/lib/clickhouse.ts`). The app keeps nothing on the local disk: there is no `.data/` folder any more (the headless browser uses a temporary profile folder and removes it after each page). The tables are created on first use. Without ClickHouse, Start fails; the top bar then shows "Session store · ClickHouse down" and the start screen says which command to run. The defaults in `.env.example` (`CLICKHOUSE_URL`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_DATABASE`) match the repo's `docker-compose.yml`. `docker compose up --build` in the repo root starts the whole stack in containers instead; the root README describes that.

| Variable | Needed for | Without it |
|---|---|---|
| `CLICKHOUSE_URL`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`, `CLICKHOUSE_DATABASE` | The session store | `http://localhost:8123`, user, password and database `markedown`: what `docker compose up -d clickhouse` starts |
| `SPARK_OLLAMA_URL` | The local models (Ollama on the DGX Spark, port 11434) | Nothing works past step 1, unless the models run on Gemini |
| `MODEL_PROVIDER`, `GEMINI_API_KEY` | `MODEL_PROVIDER=gemini` runs the model calls on Google's Gemini API instead. The switch in the top bar does the same and is remembered | The Spark is used |
| `GRADIUM_API_KEY` | Realtime voice in and out | The guide uses the browser's own voice; you can type |
| `TAVILY_API_KEY` | Web research on the company name | Tavily's keyless mode, which has a small daily cap per network; after that the guide classifies from the name and what you tell it |
| `APIFY_API_KEY` (`APIFY_TOKEN` and `APIFY_API_TOKEN` are read too) | Reading a public Instagram profile as a source (see "Instagram as a source") | Only a profile recorded in `fixtures/instagram/` can be read: the specimen `@northwindlabs.specimen` |
| `APIFY_MOCK` | `true`: recordings only, no call, no cost. `false`: always the live API | Live when a key is set, recordings when not |
| `QUESTION_BUDGET` | How many A/B questions one onboarding may ask (default 10) | Ten |
| `CHROME_PATH` | Reading web pages, if Chrome is not in the usual place | The usual macOS and Linux paths are tried |
| `EXAMPLE_SET` | The example set `npm run example:local` runs, e.g. `telli` (see below) | The built-in specimen is the example |
| `READ_COMPANY_WEB` | Set to `0` to stop the guide from reading the company's own site after the web research | The guide reads the front page and up to two brand pages |
| `AGENT_ENGINE_URL` | Where `master_brand.json` is pushed after every step (`/api/brand/sync` on the generation engine's server) | `http://localhost:8000`; if nothing answers there, the push is dropped without a word |
| `FEATURE_BRAND_IMPORT`, `FIRECRAWL_MOCK`, `FIRECRAWL_API_KEY` | An experiment: Firecrawl's brand scan of the company's site as one more source. See [`docs/experiments/firecrawl-branding.md`](docs/experiments/firecrawl-branding.md) | Off |

`MASTER_BRAND_PATH` and `DESIGN_SYSTEMS_PATH` are no longer read. No output file is written to a folder: after every step `master_brand.json`, the full brand file, the design systems and a preview of each source are written to ClickHouse (tables `brands`, `design_systems`, `sources`), where the platform app reads them. The files themselves come through the API and the download buttons.

The page shows the state of the models, voice, web research and the Instagram reader in the top bar and on the start screen, and the session store when it is down.

Try it without any documents: start, say or type a company name, then click **Use the example document** (offered when `EXAMPLE_SET` names no real brand), or **Continue without files** to see where the flow ends with nothing measured.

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
    { "file": "documents/terms-of-service.pdf", "get_it_from": "https://trust.telli.com/resources (Legal → Terms of Service → Download)" }
  ]
}
```

Every set in `local-examples/` that names a company is offered at the start of the flow ("Try it with telli"). On card 2 a set is offered only in the session of its own company: the company's name must be the set's name or start with it ("telli", also "telli GmbH"). One button reads the set's documents from this laptop, one file per request; a second, smaller one reads its web pages. A set is one company's real material, so the guide does not load it into any other company's session, also not when it is asked for by name through the API or with the words "use the example": it says whose material it is and leaves it out.

**When the files are not on the laptop.** `documents/` is gitignored, so a fresh clone holds only the files that were committed on purpose. Card 2 then says how many files of the set are missing, lists each one with the place `get_it_from` names in `example.json`, and says what still works: the set's web pages, files of your own, the address list, or going on without. A missing file is reported and skipped, not an error.

`EXAMPLE_SET=telli` in `.env.local` names the set that `npm run example:local` runs through the server; it writes `master_brand.json` and the full brand file to `local-examples/telli/output/`.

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
  ├─ source-input.ts ............... what is typed into the address list of card 2: one row per address
  ├─ discover.ts ................... from one website address: brand guide, design system, press pages
  ├─ headless Chrome ............... web pages: computed fonts, colours, backgrounds, declared values,
  │                                   named CSS variables, @font-face, buttons, corner radii
  ├─ social/ ─► Apify .............. a public Instagram profile: bio, latest 12 posts, their pictures
  │                                   (or a recording in fixtures/instagram/)
  ├─ analyze.ts .................... evidence → tokens → A/B questions (ΔE00, shares, thresholds)
  ├─ ClickHouse (Docker, :8123) .... sessions, uploads, thumbnails, model calls; the brand outputs
  └─ Ollama on the DGX Spark (or Google's Gemini API, with MODEL_PROVIDER=gemini or the switch on the page)
       ├─ qwen3.8:27b   sector, category, extra document suggestions
       ├─ qwen3.5:9b    understands a spoken answer (about 1 s)
       └─ gemma4:12b    labels what a page is (qwen3-vl:8b as fallback), says which crop is the logo,
                        and marks which sentences of a brand guide are rules
```

**Code measures, models only label.** No model ever writes a colour or a font value. Every model call must answer inside a fixed JSON schema and gets no tools. Web text and page images are treated as untrusted data.

**One list of addresses (card 2).** There is one field for web addresses. Type one and press Enter and it becomes a row; the field clears for the next. Paste several at once (separated by line breaks, spaces, commas or semicolons) and each becomes a row. One button, "Read these N pages", reads every row, one request per address, so each row shows how it went: to read, reading, read, already read, not read (with the reason and "Try again"), or cannot be read here (with the reason). `https://` is added for you; one page has one row however it is spelled (scheme, `www.`, trailing slash, tracking parameters, a plain anchor), and a fragment that is a route (`#/basics/colors` on a brand portal) is a page of its own. An email address, a word without a dot and an address inside your network are not added, and the field says why. The list takes 20 addresses at a time. The company's website, the brand pages the web research found and an Instagram profile the company's own site links to are proposed as rows; nothing is read before you press the button, and a row you remove is not proposed again. A page that forwards to a sign-in screen is not taken as a source: its row says to export it as a PDF and drop it in.

**Going on without files (card 2).** The card always has a way on. The button under the drop area says what will happen: "Continue without files" when nothing was read, "Continue with what I read on your website" when only the guide's own reading is there, "That's all I have" otherwise. Typed or spoken, "continue", "skip", "I have no files", "that's all" or "next" do the same. That is decided in code (`meansGoOn` in `engine.ts`), not by a model, so the way on does not depend on a model being reachable; "I'm not done yet" and "wait, don't continue" keep the session on the card. The button calls `POST /api/continue`. A session without any source still goes through the document plan and ends in a brand file that holds the company, its sector and the plan; colours, typefaces and logo are `not_found`, and `onboarding.nothing_measured` says why. A file or a page added later, from any step, fills them in. When a file, a page or a profile cannot be read, the guide gives the reason and names the next action: another address, a file, or "continue".

**Finding more pages.** Under the list, "Look for more brand pages on <your domain>" searches the company's site. It opens the homepage once, reads its links and its head, asks for `robots.txt`, probes sub-domains such as `brand.` and `styleguide.`, reads the sitemap, and tries a few paths (`/brand`, `/press` ...) only if a random address proves the site answers 404 for pages it does not have. At most 30 requests, four at a time, `robots.txt` respected, no cookies. What it finds becomes rows in the same list; nothing is read before the owner presses the button. A page behind a login and a PDF are listed as rows that cannot be read here: a PDF is never downloaded by the app, the owner drops it in. Only the homepage's own links are followed, so a guide two clicks deep is not found.

**Logo.** Code finds and crops the candidates; the vision model is shown up to six crops and answers with a number, or "none". The crop, a vector copy where there is one, and the address of a web asset are stored. `assets.logo_light` is the mark for light backgrounds (a dark or coloured mark), `logo_dark` the one for dark backgrounds (a light mark); that reading of the two contract keys is ours. `favicon` is the icon the website names in its head. A logo is marked `picked_by_model` until a person has confirmed it. "Looks right" (card 7) does that, except for an Instagram profile picture; on card 6 the owner can also pick the logo of another source for a document.

**Rules a guide states in words.** Code cuts a brand guide's text into sentences and keeps those that direct something about the brand (English and German cue words); with fewer than two it stops and no model is called. The model then marks, per sentence number, whether it is a rule and what about. Code copies the sentence word for word. Tone words, audience and keywords are read the same way from a guide's voice section and are marked `guide_text`.

**Not a rule, Unsure, Confirm (card 5).** Each sentence on the card "Rules your guide states" gets one of three answers (`src/lib/rule-decisions.ts`, `POST /api/rule` with `action`: `drop`, `unsure`, `confirm` or `reopen`):

| Answer | What happens to the sentence |
|---|---|
| **Not a rule** | It is removed. |
| **Unsure** | It is kept in a group of its own, "To review", with who said so and when. It is not enforced and not exported as a rule. It does not hold up the end of the onboarding: the guide says how many wait for review. |
| **Confirm** | It counts: it reaches `learned_preferences` and the design systems. |

No answer is final. An unsure sentence can still be confirmed or dropped, pressing "Unsure" again puts it back among the undecided ones, and "Reopen" on a confirmed sentence makes it undecided again. "Confirm all" covers the undecided ones only; it never sweeps up a sentence set aside as unsure. The rule set gets a new version whenever the set of confirmed rules changes, in either direction. Tone words and an audience sentence that a model pointed at in the brand's own text (a guide, a story page, Instagram captions) are listed on the same card with the same three answers, the first one worded "Not us". A yes adds exactly those words to the voice; taking it back removes what that yes added and nothing else.

Where an unsure sentence appears in the exports:

| File | Unsure rules | Unsure voice sentences |
|---|---|---|
| `master_brand.json` | `onboarding.rules_to_review`, with `unsure_by` and `unsure_at`. Not in `learned_preferences`, not in `onboarding.rule_candidates` | `onboarding.voice_to_review`. Not in `identity.tone_of_voice` or `identity.target_audience` |
| `master_brand.json?v=2` | Left out of `rules` (the schema has no status for "unsure"); `onboarding.rules_to_review` is carried over | `onboarding.voice_to_review`, carried over |
| The full brand file | Still in `rules`, with `status: "unsure"`, and listed in `gaps.rules_to_review`. A reader enforces only `status: "confirmed"` | The same two places |
| Design system files | Not there: `rules.brand` holds confirmed rules only | Not there |

With `?strict=1` the `onboarding` key is left out, and the review lists with it.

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

**What leaves the laptop:** the company name (to Tavily, in up to three searches), your voice and the guide's sentences (to Gradium), page requests to the sites you name and to the company's own site that the web research found, and prompts to the Spark over your own network. When you add an Instagram profile, its name goes to Apify and its pictures are fetched from Instagram's picture servers. With the models switched to Gemini, the prompts and the page images go to Google instead of the Spark. Uploaded files stay in the ClickHouse container on this machine (or wherever `CLICKHOUSE_URL` points).

## Instagram as a source

A company's public Instagram profile can be one more source on card 2. Type `@name` or the profile's address into the address list, or say "our Instagram is @name". It is read through Apify (the actor `apify~instagram-profile-scraper`, one synchronous run per profile), not with the headless browser, which would only meet Instagram's sign-in wall. A link to a post or a reel is not a profile: nothing is opened, and the row says to add the profile itself. The code is in `src/lib/social/`.

It is social content, not a brand guide, and every part is used as that:

| Taken from the profile | How it counts |
|---|---|
| Bio and the captions of the latest 12 posts | The brand's own words. Code strips hashtags, mentions, links and emoji. A model may point at words that say how the brand sounds or whom it speaks to; code checks that each word stands in the sentence. The result is a candidate on card 5. Nothing a caption says becomes a rule, and nothing enters the voice before the owner confirms it. |
| Post pictures | Kept as small copies (480 px wide) and counted in the pixels: a graphic post gives its flat colours, a photo gives none. The colours are approximate (JPEG) and weigh 0.2, half of an ordinary document; the whole profile counts once however many posts it has. No typeface is read from a picture, and a post does not decide whether the brand's paper is light or dark. |
| Profile picture | A logo candidate. It is kept only when the vision model takes it for the logo, it ranks behind every mark found in a document or on the website, and "Looks right" never confirms it. |
| Link in the bio | Compared with the company's website. The same site: taken to be the right account, and the page is proposed as a row. Another site: said next to the source, so a wrong account is noticed. |
| Hashtags, follower and post counts | Shown with the source. Used for nothing. |

A colour seen only in post pictures never competes with one that a document, a guide or a web page shows: it causes no question and takes a role only after theirs. Where it is all there is, the brand file marks the value `social_profile` instead of `measured`, and the design systems `social_only`. Never kept: other accounts' data (related profiles, tagged users, comments), Apify's run details, and Instagram's signed picture links. Pictures are fetched once, only over https from hosts under `cdninstagram.com` and `fbcdn.net`, without following a redirect, up to 8 MB, and only if the bytes are a JPEG or a PNG.

**The key.** Put `APIFY_API_KEY` into `.env.local` and restart the server. `APIFY_TOKEN` and `APIFY_API_TOKEN` are read too; the first of the three that is set is used. The key stays on the server and goes into one request header. `APIFY_INSTAGRAM_ACTOR` names another actor with the same input and output, if the default one ever has to be replaced. The top bar says "Social · Apify", "Social · recorded only" or "Social · no key", and `GET /api/health` reports the same under `social` (whether a key is set, never the key). Without a key, or with a profile that cannot be read, the row says in one sentence what to do; Apify's own error text never reaches the page.

**Cost.** One Apify run per profile. `src/lib/social/config.ts` notes about $0.003 per profile (28 Nov 2026) and sends a ceiling of $0.02 with every run. A profile that was read is kept with its pictures for 7 days, so the same name is not paid for twice in a week. A name Instagram does not have is charged like one it has, so it is remembered for an hour. A profile the session already holds is not fetched again. A run is given 90 seconds. A timeout is not retried, because the run may still be charged; a dropped connection, a 5xx answer and a 429 are tried once more.

**Recorded mode.** With `APIFY_MOCK=true`, or without a key, nothing is called and nothing is charged: only a profile with a recording in `fixtures/instagram/<name>.json` can be read. The repo holds one, `@northwindlabs.specimen`. It is an invented company, written by hand from the actor's published schema, with pictures drawn by `scripts/make-instagram-specimen.mjs`; the page labels it "specimen". A name ending in `.specimen` is never sent to Apify, with or without a key. The names `notfound.specimen`, `private.specimen`, `restricted.specimen`, `nocredits.specimen`, `badkey.specimen`, `ratelimited.specimen` and `timeout.specimen` play the matching failure, so each message can be seen without a key.

**Recording a real profile.** `npm run social:record -- @handle` needs the key and costs one run. It writes `fixtures/instagram/<name>.json` and the pictures next to it in `fixtures/instagram/<name>/` (Instagram's links to them expire within days, so they are saved in the same run). That profile is then read from the recording whenever `APIFY_MOCK=true` or no key is set. `--force` records it again. A recording holds a real account's public texts and pictures: decide for each one whether it belongs in the repository.

**Run once.** One real profile has come in through Apify (29 Nov); everything else was the specimen. See "Not checked yet" below for what that one run does not show.

## How a question is decided

`src/lib/analyze.ts` is a simplified version of BUILD_PLAN §5.

```
score(candidate) = D × Σ rows  A × P × role weight
  D  1.5 if a source names the value in writing, else 1.0
  A  0.9 for a source labelled "brand guideline", 0.5 for a website, 0.4 for any other document,
     0.2 for an Instagram profile
  P  share of the page (shape area, or estimated text area)
  N  noise: 0.8 for a brand guide's own styling that it never names (a portal's UI font)
```

A source counts once however many pages it has. A value seen only in the pictures of an Instagram profile does not compete with a value from a document, a guide or a web page: it stays in the candidates as support and leads only where nothing else is there.

| Situation | Result |
|---|---|
| Two values hold 25 % or more each | question |
| The declared value is not the one used most | question |
| A rival holds 10 % or more and fewer than 3 independent sources back the leader (pages of one website are one source) | question (our assumption: with thin evidence we cannot tell drift from intent) |
| A rival holds 10 % or more and no source uses both values | question: the sources disagree with each other, and one long document (a contract set in Arial) must not outvote the rest unasked |
| A rival holds under 5 % from one source | accident: kept as evidence, never asked |
| Otherwise | derived; it stays unconfirmed until a human confirms it |

**Which questions are asked.** Each question gets a priority: how much the role matters (primary colour 1, heading face 0.9, text 0.7 ... a named extra 0.1) × how undecided the evidence is (entropy of the two shares; at least 0.5 when a declared value is not the one in use) × how visible the difference is (colours: ΔE00 / 20, capped at 1). Questions are asked in that order. Below 0.1, or beyond the budget (`QUESTION_BUDGET`, default 10; 2 suits a short demo), a question is parked: the leading value is kept, stays unconfirmed, and is listed under `onboarding.parked_questions`. "Ask me" in the page brings a parked question back. The weights are our first guess.

**Looks right.** The page shows a sample slide drawn from the current values (card 7, "Does this look like you?"). One button confirms every value nothing in the sources contradicts, and the logo; a logo that is only an Instagram profile picture is left out. Values with an open or parked question are left out: a batch click must not swallow a conflict. A colour question shows the same slide twice, once per option, with a dashed ring around what differs. When a brand typeface is not installed on the computer, the slide uses a stand-in of the same kind and says so.

**Design or drift?** A second value that is seen only where the leader is seen too (a tint next to its base colour, muted text beside body text, a display face beside the text face on the same page) is part of the design: it is kept as a candidate and no question is asked. A second colour of the same hue that is 10 ΔE00 or more away becomes a token of its own (`color.primary-light`). A value that turns up in a different source than the leader is drift, and is asked.

**Which colour is the primary?** In this order: the role written next to the value in a source ("Signal Blue (primary)"); a hint from the company's website, which is a name in its stylesheet (`--primary`, `--brand`) that the page really paints with, or the fill of its main button; else the colour with the most weight. A hint names a role and adds no weight. Variables of CSS frameworks (`--bs-*`, `--tw-*`, `--wp-*` ...) and their default values are ignored, and so is the stylesheet of a brand guide's own page.

**Ink and paper are not always grey.** A very dark or very light colour with a little hue (navy text, a cream page) and a slate grey that only ever sets text count as neutrals, unless the brand names them as brand colours. A grey the guide calls primary ("Black (primary)") is the primary. When the large backgrounds in the sources are dark, the roles turn round: light text, dark background, and the tokens carry `context: "screen-dark"`.

Colours merge below 2 ΔE00, count as near variants below 5, and compete only inside one hue family. Two declared colours are never rivals: a declared palette keeps its names (`color.primary`, `color.medium-blue`, `color.accent` ...). A typeface seen under a shorter name ("Diatype") counts for the declared name that contains it ("ABC Diatype"). When two typefaces are both declared for one role, the question says so and "both" keeps them. Recency is not scored yet.

## Output 1: `master_brand.json` (the team contract)

`GET /api/master-brand?sessionId=…` returns the result in the format the repo README defines under "Data Contract". Add `&download=1` for a file and `&strict=1` for the contract keys only. The app no longer writes the file to disk (`MASTER_BRAND_PATH` is not read any more): after every step the latest version goes into the ClickHouse table `brands`, one row per `brand_id`, and is pushed to `AGENT_ENGINE_URL`.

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
| `identity.target_audience`, `tone_of_voice`, `keywords` (again) | words copied from a brand guide's voice section, marked `guide_text`. The audience, or a tone list, is `confirmed` only when the owner said yes on card 5 to the sentence it comes from (for the tone list: to every word in it) | `null` / `[]` |
| `learned_preferences.presentation_rules` (again) | plus the rules from a guide's text that the owner confirmed | |
| `layout_preferences.style_archetype`, `density`, `assets.hero_images`, `visual_edit_rules` | not extracted yet | `null` / `[]` |

The generation engine's loader (`src/models/brand.py` on the `mvp/agentic-presentation-generator` branch) accepts `null`, extra keys and `pt` sizes, and reads the `onboarding` extension. It replaces every `null` with its own default (for example `#3B82F6` for a missing secondary colour), so a gap here shows up there as a colour or font that is not the brand's. The four colour fields above no longer reach it as `null`. Fonts, tone of voice, audience, keywords and layout still do: the loader should read `field_status` and keep its own defaults apart from brand values. `onboarding.open_questions` must stay a number for it; the details are in `open_question_details`.

Two things to agree with the team:
- **Type sizes carry the unit of their source,** `px` from web pages and `pt` from PDFs. Both are valid CSS lengths, but the contract example uses `rem`.
- **One extra top-level key, `onboarding`.** It says how each value got there (`field_status`: `confirmed`, `declared`, `measured`, `social_profile`, `brand_scan`, `picked_by_model`, `guide_text`, `css_variable`, `derived`, `website_headline`, `palette_order`, `flexible`, `open_question`, `not_found`) and carries what the contract has no place for: the full named palette, a declared type scale with full family names, the three contract levels with face, weight and line height (`typography_roles`), the rule behind each derived value (`derived`), the text colours to use on top of the brand colours with their contrast (`companions`, WCAG 2.2, computed and never copied), the line colour, the shape of boxes and buttons on the website (`shape`), the typefaces the website ships (`web_fonts`) and its dark colour set (`dark`), what a guide prints for a colour besides its hex code (`palette[].print`: Pantone, CMYK, RGB, RAL, the spot ink of a print file) and the places where a guide contradicts itself (`source_notes`), the vision, the company summary, the sector, the document plan and the values the owner rejected (`avoid`). Since 29 Nov also: the rules and voice sentences the owner marked unsure (`rules_to_review`, `voice_to_review`), the values picked by hand for a document on card 6 (`design_choices`), the Instagram profiles among the sources (`social`: handle, bio, link in the bio, posts read, hashtags; `null` when none was read), and `nothing_measured`, a sentence that is set when the owner went on without a usable source, so that a reader does not take the empty visual fields for a brand without colours. `?strict=1` leaves it out.

The contract describes onboarding as "website URL → master_brand.json". Web pages are now a source, so colours, typefaces, type scale, mission and a tagline come from the URL. A logo comes from the sources too. Tone of voice, target audience and keywords come out only where a brand guide or the company's own text states them (see the table above).

## Output 3: one design system per document

`master_brand.json` says what the brand is. A design system file says how one kind of document is built from it. Every document on the plan gets one, so a company with ten planned documents gets eleven files: ten design systems and an `index.json`.

- In the store: the ClickHouse table `design_systems`, one row per brand and document plus an `_index` row, rewritten after every step. Nothing is written to disk any more (`DESIGN_SYSTEMS_PATH` is not read).
- By API: `GET /api/design-systems?sessionId=…` (index), `&doc=<id>` (one document), `&all=1` (everything in one JSON); add `&download=1` for a file.
- On the page: card 6, "Design systems", draws a picture of each document from its file, lists type, colours and blocks next to it, and downloads them.

What one file holds:

| Key | Holds | Where it comes from |
|---|---|---|
| `document` | id, label, format (`archetype`), medium, page size and margins | `data/document-archetypes.json` |
| `colors` | text, background, surface, primary, secondary, accent, each with its token and status; `on-primary` and `on-accent` | the brand's tokens; the two "on" colours are whichever of background, white or text reads best, computed |
| `typography.roles` | title, h1, h2, lead, body, small, caption: font, size, weight, line height, and the source of each size | the brand's own type scale kept in proportion (telli's "Heading 1 · 52/55" becomes a 91 px title on a slide with a 28 px body), capped for the format; a format default where the brand states no scale |
| `blocks` | the parts of the document (letterhead, items table, cover, title slide ...), each with its resolved type and colours and the contrast of every text-on-fill pair (WCAG 2.2) | format from the catalogue, values from the brand |
| `rules` | the brand's confirmed rules, the values to avoid, and the format's own conventions (kept apart: they are not brand rules) | onboarding answers; the catalogue |
| `examples` | uploaded sources of this document type, what was measured in them, and where they drift from the brand | measured |
| `owner_choices` | the values the owner picked by hand for this document on card 6 (see below); empty when everything is as measured | the owner's picks |
| `status` | `ready`, open questions that touch this document, counts of confirmed / declared / assumed / chosen values, notes | computed |
| `css_variables` | `--brand-*` (the engine's names) and `--doc-size-*` | computed |

The format catalogue has 12 archetypes (letter, agreement, report, one-pager, slides, social, email, small print, form, list, large format, on-screen document). A document type is matched to one by its name; all 116 types in `data/document-sets.json` match. For a type the user adds that matches nothing, the fast model on the Spark picks a format from the list. No model writes a colour, a typeface or a size.

Page sizes, margins and the blocks of each format are conventions from the catalogue, not measurements of the brand. A divider line that would not show on the page (a surface colour equal to the background) is replaced by a tint of the text colour and marked as computed.

### Choosing another value for a part of a document (card 6)

Each picture on card 6 is clickable. A click on a part of it (a band, a headline, the logo, the page itself), or on "change" next to a typeface, a colour or the logo, opens a small window with the other values the sources show for that part (`src/components/element-picker.tsx`, `src/lib/design-overrides.ts`).

- **What can be picked.** Ten parts: the primary, secondary, accent, text, background and surface colour, the heading and the body typeface, the logo on light and on dark backgrounds. The list holds only values the sources show: first the rivals the analysis weighed for that role, with their share of the evidence, then both options of that role's question on card 4, values measured for neighbouring roles, typefaces a guide's type scale names, the rest of the palette, near variants of a colour, and for a logo the crop of each source. Nothing can be typed in; the route answers 400 for a value the sources do not show.
- **Whether it fits.** Each value is shown as it would stand in this document. The server builds the document once more with the value in place, so a colour too pale for the text on it, or a light logo for a light page, carries a note that says so. A part with nothing else to offer is not a click target. A value the owner decided against on card 4 is listed but cannot be picked.
- **For one document or for all.** A pick changes that document. A second button extends it to every document; a document's own pick wins over a pick for all. A third button takes it back, and so does picking the measured value again. A brand that is dark on screen and light on paper picks text and page colours per document only.
- **What a pick does not change.** It is a choice about that document, not a measurement and not a rule for the brand. Tokens, questions, rules and the rule set version stay as they are, and the guide says nothing. What follows from the pick inside the document does follow: the text colour on a chosen band, a secondary that falls back to a chosen primary, the contrast checks.
- **Card 4 still wins.** An A/B answer against a value takes back every pick of that value, so no document keeps a colour or typeface the owner banned.

How picks are stored and marked:

| Where | What it holds |
|---|---|
| The session | `design_overrides`: per document id, or `"*"` for every document, the part, the value, `chosen_by`, `chosen_at` and what stood there when the pick was made |
| The route | `POST /api/design-systems` with `{ sessionId, doc, slot, value }`; `value: null` takes one pick back, `{ doc, reset: true }` all picks of that document. `GET …&all=1&picker=1` adds the lists the page shows; they are never part of a downloaded file |
| A design system file | The value's `status` is `chosen` instead of `measured` or `declared`, with a `chosen` note (by whom, when, for this document or all, what it replaces). `owner_choices` lists every pick with what the sources say about the value; `status.values.chosen` counts them, and so does `chosen` per document in `index.json`. A typeface carries "typeface chosen by the owner ... not measured" in its `source` |
| `master_brand.json` and the full brand file | `onboarding.design_choices` and `design_choices`: each pick with its document, part, value and the value it replaced. The contract fields, `field_status` and the tokens above them stay as measured |

A pick stays when the sources are read again and no longer show the value; the file then says so. A pick for a document that was unticked from the plan is not exported, and is back when the document is ticked again.

### The richer format: `?v=2`

`GET /api/master-brand?sessionId=…&v=2` returns the same contract keys, never `null` where a fixed rule can fill them, plus a token tree in DTCG 2025.10 form (brand colours and ramps, roles, component tokens for slides, documents, tables, buttons, cards and charts), modes (light and dark, screen and print), fonts, assets, voice, rules and a quality score. Every token says how it got there. The schema is `research/spark/schema/master_brand.v2.schema.json`; `&compact=1` leaves out evidence lists and ramps. A telli export is about 105 kB (85 kB compact): a reader that puts the brand file into a prompt must leave `tokens` out. Radius, archetype and density that onboarding did not find take the generation engine's own defaults there and are marked `defaulted`.

## Output 2: the full brand file

`GET /api/profile?sessionId=…` returns everything behind it. Object and field names follow BUILD_PLAN §4.

| Key | Holds |
|---|---|
| `brand` | name, slug, sector / family / category, research sources, `rule_set_version` |
| `document_plan` | the document types on the plan and whether an example was uploaded |
| `design_choices` | the values the owner picked by hand for a document on card 6; `tokens` are untouched by them |
| `sources` | uploaded files with a label per page |
| `tokens` | DTCG-style paths (`color.primary`, `font.heading`) with `status`, `confidence`, `score_breakdown` |
| `rules`, `exemplars` | one rule per answered question, with a good and a bad example; the sentences from a guide's text with their status (`candidate`, `unsure`, `confirmed`) |
| `questions` | what was asked, why, and the answer (including what was heard) |
| `evidence` | one row per observation: file, page, role, salience, raw value, extractor |
| `gaps` | planned documents without an example, open questions, unconfirmed tokens, and the rules marked unsure (`rules_to_review`) |

## Files

```
data/chatgpt_business_taxonomy.json   the sector taxonomy
data/document-sets.json               sector → document types (typical / maybe); a first draft from template galleries
data/document-archetypes.json         the 12 formats a document can take: page, blocks, size limits
data/examples/                        example document and example output
local-examples/                       example sets for real brands (downloaded documents stay local)
fixtures/instagram/                   the specimen profile @northwindlabs.specimen and its pictures; recordings of real profiles go here
fixtures/branding/                    recorded answers for the Firecrawl experiment
scripts/                              run the examples, check the colour maths, check the voice round trip
scripts/record-instagram-fixture.mjs  npm run social:record -- @handle: one paid Apify run, saved as a recording
scripts/make-instagram-specimen.mjs   draws the specimen's pictures
docs/plans/                           plans, see below
docs/experiments/                     the Firecrawl brand scan experiment
tests/                                npm test: offline, no network, no model, an in-memory store
src/lib/engine.ts                     the guide: script, steps, answers → rules; continueFromUpload, decideRules, chooseDesign
src/lib/analyze.ts                    evidence, scores, questions
src/lib/master-brand.ts               the team's master_brand.json contract
src/lib/master-brand-v2.ts            the richer format (?v=2)
src/lib/design-system.ts              one design system per planned document; applies the picks of card 6
src/lib/design-overrides.ts           card 6: what can be picked for a part of a document, how a pick is stored and exported
src/lib/rule-decisions.ts             card 5: Not a rule / Unsure / Confirm / Reopen, and what each does to the voice
src/lib/source-input.ts               card 2: an address typed or pasted → rows of the list; why a page was not read
src/lib/example-match.ts              which example set belongs to which company
src/lib/social/                       Instagram through Apify: config.ts (key, mock, cost cap), apify.ts (the call and its errors),
                                      instagram.ts (profile → source), images.ts (guarded picture download), handle.ts, store.ts, types.ts
src/lib/type-scale.ts                 reading a type scale a brand guide states
src/lib/profile.ts                    the full brand file
src/lib/measure.ts                    MuPDF extraction, and finding the values a source states in writing
src/lib/webpage.ts                    web pages through headless Chrome
src/lib/taxonomy.ts                   sector classification and document plan
src/lib/spark.ts, tavily.ts           clients for the models (Spark or Gemini) and web research
src/lib/store.ts, clickhouse.ts       the session store: sessions, uploads and brand outputs in ClickHouse
src/lib/client/voice.ts               Gradium realtime voice in the browser, with fallbacks
src/app/api/*                         thin routes over engine.ts
src/app/api/continue                  POST: on from card 2 with whatever was read, also with nothing
src/app/api/upload                    POST: a file, { url }, { urls }, { instagram: "@name" } or { example }
src/app/api/rule                      POST: { ids, action } with action confirm, unsure, drop or reopen
src/app/api/design-systems            GET: the files; POST: a pick of card 6, or taking one back
src/app/api/health                    GET: the setup, with `social` (key set, mode, recorded names) and `clickhouse`
src/components/*, src/app/page.tsx    the page
src/components/source-list.tsx        card 2: the address list
src/components/example-sets.tsx       card 2: the example set of this company, and what to do when its files are missing
src/components/social-preview.tsx     card 2: what was taken from an Instagram profile
src/components/element-picker.tsx     card 6: the window that opens on a part of a document's picture
src/components/doc-picture.tsx, design-gallery.tsx   card 6: the pictures, drawn from the design system files
```

Plans in `docs/plans/` (plans only, unless they say otherwise):

- [`extraction-v2.md`](docs/plans/extraction-v2.md): getting the whole brand out, not only colours and typefaces. Its steps 0 and 1 are built.
- [`brand-variants.md`](docs/plans/brand-variants.md): one company is not one voice and one look: units such as DB Cargo, and contexts (audience, channel, language) that hold only what differs from the master brand. No product code was changed for it.
- [`brand-advisor.md`](docs/plans/brand-advisor.md): an advisor for companies with little or no brand material: say what was not found, let the owner react to directions and pairs, and keep what is theirs. No product code was changed for it.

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

Checked on 29 Nov, for the branch `onboarding-v3` (card 2, Instagram, card 5, card 6). Almost all of it is checked by tests, not in the browser:
- `npm run typecheck` passes. `npm test` passes: 232 tests in 17 files. They run offline: `fetch` throws in the test setup, the store is a map in memory, and only recordings are read.
- **Card 2** (38 tests in `continue-without-files.test.ts` and `source-input.test.ts`): addresses are parsed, de-duplicated and refused with a reason; a paste is cut into rows; many wordings of "I have nothing more" lead on, and their opposites do not; a session with zero files reaches the end, and its brand file says that nothing was measured; `POST /api/continue`; `POST /api/upload { urls }` with one request per address and a closing one; a batch in which every address fails gets a reason per address and names the next step; another company's example set is refused; a set whose files are missing tells the page where they come from.
- **Instagram** (60 tests in `tests/social/`): the request as it would be sent (endpoint, the key in a header only, one name, the cost cap, the run timeout), against a stand-in for `fetch`; every error code and its sentence; recorded mode and the specimen; a profile becoming a source with evidence at 0.2 that never stands against a document's colour; the picture download (Instagram's hosts only, no redirect, size cap, real JPEG or PNG); the 7-day copy and the one-hour note for a missing name; `POST /api/upload { instagram }`; "our Instagram is @name" said to the guide.
- **Card 5** (16 tests in `rule-decisions.test.ts`): the four actions and what `POST /api/rule` refuses; unsure is kept and is not a yes; reopen; "all" covers the undecided ones only; a yes adds words to the voice and taking it back removes exactly those; where an unsure rule stands in `master_brand.json`, in `?v=2`, in the full brand file and in the design systems; unsure rules do not hold up the end.
- **Card 6** (22 tests in `design-overrides.test.ts`): what is offered per part and in which order; a value the sources do not show is refused and the session stays untouched; a pick changes one document and what follows from it while the tokens stay as measured; one document against all documents; taking a pick back; a picked logo; a pick that outlives a new reading of the sources; an answer on card 4 that takes picks back; the picks in the brand file next to the measured values.
- The new routes answer on the running server (by `curl`, without a model or a paid call): `POST /api/continue` gives 404 for an unknown session and asks for the company first on a new one; `POST /api/design-systems`, `POST /api/rule` and `POST /api/upload { instagram }` refuse a wrong request with 400 and a reason; `GET /api/health` reports `social` and `clickhouse`.
- The session store on the development machine holds sessions, uploads, brands, design systems and sources in ClickHouse. All but one of the Instagram sources in it are the specimen.

Two checks of 28 Nov above describe things that no longer exist: the optional file output of `master_brand.json` and the design systems "written to disk". Both go to ClickHouse now.

Not checked yet:
- **The live Apify call was run once to a result, and only once.** On 29 Nov, in the browser, `@zeitfuerbrot` was read with a real key: the bio, 12 posts and their pictures came in (so Instagram's picture servers let the download through), the bio link matched the company's website, and one caption sentence was offered on card 5. Still unconfirmed: the price (the $0.003 is a note in the code, not a charge we looked up), a private profile, an account without credits, and a profile whose posts are graphics rather than photos (this one gave no flat colour). `npm run social:record` has not been used: the only file in `fixtures/instagram/` is the specimen, written by hand from the actor's published schema. Before that, a read of `@telli` answered "no public profile with that name".
- **The 29 Nov changes in the browser, clicked through once** (Chrome, one session for a company that is not an example set, voice off): the address list (Enter adds a row, a non-address stays in the field with the reason, one button reads all, each row shows its state, a dead address fails with its reason and "Try again"), the Instagram panel for the specimen and for the real profile, the three buttons on card 5 with the "To review" group, and on card 6 a click on a table, the picker window, a pick that changed the picture, and Escape. Not clicked: a paste of several addresses, "Try again" itself, the panel for a set whose files are missing, "Reopen", "use it in all documents" and the resets, keyboard use of the picker, a screen reader, a phone-width window.
- `POST /api/design-systems` has no test of its own as a route; the code behind it has, and the route was called once with a wrong request.
- "I have no files" and "our Instagram is ..." were tested as text, not spoken into a microphone.
- `npm run build` was not run on this branch; the check of 28 Nov is from before these changes. The terminal runs (`npm run example`, `example:local`, `try`) were not repeated either.
- **The stored example outputs are older than this code.** `data/examples/` and `local-examples/telli/output/` were generated before two lines of work were merged (28 Nov, evening), and before the changes of 29 Nov. Regenerate them with `npm run example` and `npm run example:local`.
- **Voice in the browser with a real microphone.** The round trip above ran from a script, and the mic button was checked only for its states on the page. Nobody has yet spoken to the page: microphone capture, echo while the guide talks, and turn-taking in a noisy hall are untested.
- Real offers and invoices: the real documents measured so far are two legal PDFs, one slide deck and one picture-only booklet.
- Pixel colours on a real scan from paper: the picture-only PDF tested was a digital export. Paper, lighting and JPEG noise will blur the peaks.
- Own-site detection for a company whose name is a common word or whose domain is not its name.
- Nothing has yet rendered a document from a design system file, so the formats are untested as layouts.
- Web pages behind a login, and pages that only render after a click.
- `master_brand.json` in the generation engine: the field types were matched by reading its loader code; the loader itself was not run on these files.

## Known limits

- PDFs, PowerPoint, Word, web pages and public Instagram profiles. No image files yet. Reading a web page needs Chrome on the machine that runs the server.
- The server does not start an onboarding without ClickHouse. Uploaded files are kept there as base64 text in one table: enough for a demo, not built for volume.
- Instagram is the only social network, and only public profiles: a private one, or one Instagram shows only to signed-in or adult visitors, fails with a reason. The latest 12 posts are read, the first picture of a carousel and the cover of a video. Colours from post pictures are approximate, typefaces cannot be read from them, and hashtags are shown but not used. The profile's name goes to Apify, a service outside the laptop.
- Card 2: the list takes 20 addresses at a time and reads them one after the other. Rows that were typed but not read yet live in the page only: a reload loses them. An example set is matched to a company by name alone ("telli Consulting" would be offered telli's set).
- Card 5: "Not a rule" removes the sentence for good. There is no undo for it in the session, only for Unsure and Confirm.
- Card 6: ten parts can be changed (six colours, two typefaces, two logos), and only to values the sources show. Sizes, spacing, the position of the logo and the blocks of a format cannot be changed by hand. A pick changes design system files only: a reader of `master_brand.json` sees it in `onboarding.design_choices` and nowhere else.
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
