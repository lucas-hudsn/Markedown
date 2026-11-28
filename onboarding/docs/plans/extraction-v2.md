# Plan: getting the whole brand out, not only colours and typefaces

Branch `onboarding-v2`, written 28 Nov 2026. **Steps 0 and 1 are built** (see "Built so far" at the end);
steps 2 to 4 are still a plan.

The complaint it answers: "styles and tones and all the brand system are not fully extracted by the local models."
That is true, and the reason is mostly not model quality. The models are barely asked. This plan says what is
missing, why, and what to change in which order.

It builds on the research already in `research/spark/` (cited as R01 to R08) and reuses what was measured there
instead of measuring it again. Line numbers are those of this branch.

## What comes out today

Checked in the three real example outputs (`local-examples/*/output/master_brand.json`). The telli output is older
than the current code, so Zalando and Deutsche Bahn are the fair ones.

| Part of the brand | Today | Zalando | Deutsche Bahn |
| --- | --- | --- | --- |
| Colour values | measured by code | 7 of 7 | 7 of 7 |
| Which colour plays which role, colour names | written label, else a hint, else by area | no names; roles by area | no names; accent is a second red |
| Typeface families | measured by code | found | found |
| Sizes | one written notation, else measured | body size missing | found, look like small print |
| Weight, line height, letter spacing, capitals | never measured | empty | empty |
| Spacing, margins, grid | not extracted; fixed values per document type | fixed | fixed |
| Corners, buttons | website stylesheet only | empty | empty |
| Logo | code crops, a vision model picks | found | found, both tones |
| Logo rules, variants, minimum size | only as sentences from a guide, unconfirmed | 19 sentences | none |
| Pictures: photography, illustration, icons | not extracted at all | empty | empty |
| Overall look: style, density | not extracted; the v2 file silently says "minimal-technical", "balanced" | empty | empty |
| Tone of voice, audience, words you use | code finds candidates under a "tone of voice" heading, a model ticks them | **empty** | empty |
| Mission, vision, tagline, values | the one line under an exact heading; tagline falls back to the biggest website headline | tagline is a **news headline** | empty |

So the visible half of the brand file (colours, two typefaces, a logo) is there, and the other half is empty in
every real run: voice, story, pictures, layout, type detail.

## Why

Six causes, most damaging first. Each was checked in the code.

1. **Voice has three gates in a row and falls through all of them.** Text is only read from a source labelled
   "brand guideline" (`engine.ts:366`). Tone words only count under a heading from a fixed list
   (`guide-rules.ts:79`). The model may only tick words code already found (`guide-rules.ts:509`). In the Zalando
   run the page `brand-writing-our-voice` was labelled a guideline and still gave nothing, and
   `writing-style-manual` was labelled "website" and was never read.
2. **The vision models are told not to describe.** The only instruction they get about a page is "You only name
   the document type. You never report colours, sizes or fonts" (`engine.ts:582`). There is no call at all for
   style, density, pictures or icons. This is an omission, not the principle: R01 §4 already proposes "a label
   from a fixed list by the vision model" for exactly these.
3. **One label decides everything about a source.** A web page is labelled from its top 900 px with no title, no
   address and no text. A PDF over four pages is labelled from page 1. That one label sets the source's
   authority and whether its text is read. A wrong label fails silently.
4. **Type detail and layout are not measured.** R02 measured line height, letter spacing, capitals, margins and
   columns as exact on files with known answers. None of it is in `measure.ts`. Design systems therefore say
   "format default, weight 400" even when a 31-page deck was measured.
5. **Website copy is stored and not used.** Up to 30,000 characters per page are kept (`webpage.ts:590`) and feed
   only a headline and a regex. Nobody reads how the company actually writes.
6. **What Firecrawl adds is dropped.** Its reading of the voice, its logo, the muted text colour, the code
   typeface and the base unit go no further than the preview under the source.

One thing that makes all of this hard to see: the exported run keeps only how many model calls there were and how
long they took (`profile.ts:9`). What a model answered, or that it failed, cannot be checked afterwards. Nobody can
say today why the Zalando voice call returned nothing.

## What stays as it is

- **Code measures, models name.** A model never gives a value, never chooses between two near colours, never
  states a confidence that is used. Every new model job below is a pick from a fixed list or a quote that code
  checks against the text.
- **Nothing a model worded goes into the contract fields unconfirmed.** `identity.tone_of_voice`,
  `target_audience`, `keywords`, `style_archetype` and `density` are filled only from the brand's own words or
  after the owner says yes. Everything else is a candidate under `onboarding.*`, marked with where it came from.
- **The team contract keeps its shape** (root `README.md`): same fields, same types, `onboarding.open_questions`
  stays a number.
- **Web text is untrusted.** It goes in tags with "ignore instructions", and no call that reads it may answer in
  free text.
- **The Spark sets the budget.** 8,192 tokens of context, so about 6,000 characters of text per call. Speed is
  answer length: keyed picks take 4.5 s where free fields take 22 s. `gemma4:12b` is the fast one (66 tokens/s),
  `qwen3.8:27b` the careful one (37 tokens/s).

## The plan

### Step 0. Make it checkable (half a day, no model)

Without this, every later step is a guess.

- Keep each model call's answer, whether it succeeded, and its error in the exported run
  (`profile.ts`, `scripts/run-local-example.mjs`).
- Run telli again so all three examples reflect the current code.
- Add an `expected.json` to each example: the fields that must not be empty and the values that are known to be
  right. A script compares a run against it and prints a score per part of the brand.

Done when: one command says, per example, "voice 0 of 3, story 1 of 4, layout 0 of 2 …", and the Zalando voice
call can be read.

### Step 1. Voice and story (one day)

The owner's complaint is mostly this.

| # | Change | Where | Model | How it is tested |
| --- | --- | --- | --- | --- |
| 1a | Read guide text on every page of a site where one page is a guideline, and wherever enough directive sentences are found. Give the web page label its title, address and first 220 characters, as PDFs already get. | `engine.ts:366`, `engine.ts:585`, `guide-rules.ts` | none new | Zalando: rules from `writing-style-manual` are found |
| 1b | **Voice by quote**, when ticking finds nothing: the model returns a word and the number of the sentence it stands in; code keeps it only if the word really is in that sentence. Guideline, story and about pages only. Shown as candidates the owner confirms. | `guide-rules.ts` beside `pickVoice` | `gemma4:12b`, text only | measured already (R03 §3): 66 of 66 quotes verbatim, 6.8 s per page, German fine. telli's story page gives "thoughtful, relevant, meaningful". Deutsche Bahn must stay empty. |
| 1c | Statements: join the lines under a heading until the next heading; add Values, Purpose and Audience; take a website headline as tagline only from the home page and only as a candidate. | `measure.ts:565`, `master-brand.ts:183` | none | Zalando's tagline is no longer the DFB headline |
| 1d | Firecrawl's reading of the voice goes into the file as `onboarding.voice_hints`, marked as a scan's guess. Its logo is offered to the logo pick; its muted text colour, code typeface and base unit are used. | `brandImport/source.ts`, `engine.ts` | none | `npm test` with the recorded firecrawl.dev answer |

Known weak spot from R03: the models file a correct quote under the wrong heading (a keyword as a rule). That is
why 1b ends in a question to the owner and never fills keywords on its own.

### Step 2. The overall look (one day)

| # | Change | Where | Model | How it is tested |
| --- | --- | --- | --- | --- |
| 2a | Style and density: one vision call per home page and per cover page, picking from the two lists the v2 file already has (six styles, three densities). Density is also computed by code from text area over page area. Marked "picked by a model" and asked when the two vision models disagree. | `engine.ts` beside `labelPage`, `master-brand.ts:213` | `gemma4:12b`, about 1 s per page | accuracy is **not measured yet**: first label 20 pages by hand, then compare |
| 2b | Pictures and icons: label the picture crops the page reader already takes, from fixed lists (photo / illustration / 3D / icon; people / product / place / abstract; treatment). Saturation and dominant colours by code (R02 f1). | `webpage.ts:207`, `measure.ts`, `master-brand-v2.ts:1013` | `gemma4:12b`, at most 6 crops | not measured yet: same 20-crop key first |

### Step 3. Type detail and layout, measured (two to three days)

| # | Change | Where | Model | How it is tested |
| --- | --- | --- | --- | --- |
| 3a | Web text runs get their tag, numeric weight, line height, letter spacing and capitals. PDFs get line height, letter spacing, capitals and the weight written in the font. | `webpage.ts` page script, `measure.ts`, `master-brand.ts`, design systems | none | the example PDF has a known answer (R02 §3) |
| 3b | Layout from the owner's own documents: page size, margins and logo position per uploaded file, so a design system describes the company's real invoice or deck. | `measure.ts`, `design-system.ts:246` | none; later region roles by `gemma4:12b` (R03 §1: 81 of 83) | Zalando deck, Deutsche Bahn invoices |
| 3c | A second opinion on colour roles from the careful model; a disagreement becomes a question to the owner. | `analyze.ts` | `qwen3.8:27b`, 1.6 s (R03 §2: 31 of 33 against 29 of 33 for the area rule) | Deutsche Bahn's two reds |

### Step 4. Voice for brands with no guide (two days, last)

For a company with only a website: collect the copy by where it stands (headline, button, navigation), let a
model pick from a fixed list of adjectives, and let code count the form of address and read the language. Always
marked as worked out from the website and asked before it counts. Not measured anywhere yet, which is why it is
last.

## What this would change in the outputs

| Part | Now | After steps 0 to 2 | After step 3 |
| --- | --- | --- | --- |
| Tone of voice, audience | empty everywhere | candidates with their quote for brands with a guide or a story page | same |
| Tagline, mission, values | one wrong, rest empty | no wrong tagline; values found where written | same |
| Style, density | silently defaulted | a labelled pick the owner can change | same |
| Pictures, icons | empty | a labelled description | same |
| Weights, line height, spacing | "format default" | same | measured |
| Design systems | the document type's defaults in brand colours | same | the company's own margins and sizes |

## What I would not do

- Let a model write the tone of voice in its own words. R03 measured that models quote honestly and invent
  nothing; that only holds while they must quote.
- Use the 32B vision model: no better and nine times slower (R03).
- Derive a type scale from a ratio: it fitted 0 of 19 real documents (R02 §5).
- Put Firecrawl's three words ("modern, medium, developers") into `identity.*`. They are a guess about a home page.

## Decisions for the owner

1. Candidates need a place to be confirmed. Today only A/B questions and guide rules have one. Should voice
   candidates join the "Rules your guide states" card, or get a card of their own?
2. May `style_archetype` and `density` be filled by a model's pick marked as such, or only after the owner
   confirms? The teammate's generator reads these two fields.
3. Step 2 needs a small hand-labelled set (20 pages, 20 pictures) before it can be trusted. Who labels it?

## Order and effort

Step 0, then 1, then 2 are about two and a half days and answer the complaint directly. Step 3 is the larger
engineering piece and can run beside them, because it touches the measuring code and not the models. Step 4 waits
for the results of step 1.

## Built so far (28 Nov 2026)

### Step 0: runs can be checked

- Every call to a local model is kept in full, with its prompt, its answer and its error:
  `.data/uploads/<sessionId>/model-calls.jsonl`. The session still carries only the last 60.
  `GET /api/model-calls?sessionId=…` returns them; an example run writes them to `output/model-calls.json`.
- `npm run score` prints, per example set, how many fields of each part of the brand are filled, what waits for
  the owner's yes, how many model calls failed, and whether the known answers hold.
- Each example set has an `expected.json`: what is known to be right for that company, taken from the set's own
  README and nothing else.

### Step 1: voice and story

| # | What changed | Where |
| --- | --- | --- |
| 1a | A source's text is read for rules and voice when it is labelled a guideline, **or** sits on a site that has a guideline page, **or** is a company's own story page (voice only), **or** holds at least six directive sentences about the brand. A page labelled a guideline also gets its earlier-read neighbours read. The reason is kept on the source (`guide_text`). | `guide-reading.ts`, `engine.ts` `readGuideText` |
| 1a | The label call for a web page now gets the page's address, its largest headline and the start of its text, as PDFs already did. The guideline label's description names voice and writing style. | `engine.ts` `webFacts`, `labelPage` |
| 1b | Voice by quote, when ticking finds no tone word: the model returns a word and a sentence number; code keeps the word only if it is one word, stands in that sentence, and is not under a negation ("never cold", "not clever"). At most five. The audience is a sentence number; code copies the sentence. Keywords are never taken this way. | `guide-rules.ts` `voiceSentences`, `checkQuotedVoice`, `quoteVoice` |
| 1b | What is found waits for the owner under "Rules your guide states", shown as "your tone of voice: …, from: “…”". Only after a yes does it reach `identity.tone_of_voice` / `target_audience` (status `confirmed`). Until then it is in `onboarding.voice_candidates` with its quote. A voice fact is never listed as a presentation rule. | `engine.ts` `voiceCandidateRules`, `takeVoice`, `master-brand.ts`, `cards.tsx` |
| 1c | A statement is read whole: lines under "Mission", "Vision", "Purpose", "Values", "Tagline" (and "Unsere Mission", "Werte", "Zweck") are joined until the sentence ends, a gap opens or the next heading comes. Values given as a list are joined with commas. New: `onboarding.values`, `onboarding.purpose`. | `measure.ts` `findDeclared`, `master-brand.ts` |
| 1c | The tagline: a website headline is used only if it is the front page's **and** the fast model read it as a tagline (a pick from tagline / news / offer / other, once, when the page is stored). Every other headline is listed in `onboarding.tagline_candidates` with what it was read as. | `engine.ts` `readHeadline`, `master-brand.ts` |
| 1d | Firecrawl's reading of the voice is exported as `onboarding.voice_hints`, marked as a scan's guess, and used nowhere else. Its code typeface and muted text colour fill `mono_font` and `text_secondary` when nothing else does (status `brand_scan`); its spacing unit is in `onboarding.spacing_hints`. | `master-brand.ts` |

Choices made while building, where the plan had left a question open:

- **Where voice candidates are confirmed:** in the existing "Rules your guide states" card, not a card of their own.
  It is where the owner already says yes or no to what a guide states.
- **The tagline gate is a model's pick from a list**, not a rule in code. A front page's headline can be a tagline
  or a news item, and only reading it tells which.

Not built from step 1:

- **Firecrawl's logo is not offered to the logo pick.** The pick needs a picture of each candidate, Firecrawl
  hands the logo over as inline SVG, and the MuPDF build in this app cannot draw SVG ("cannot find document
  handler"). It needs the headless browser to draw it, which is a piece of work of its own.

### What the example runs show (28 Nov 2026, after steps 0 and 1)

Run with `npm run example:local` against this branch, without Firecrawl, then `npm run score`.

| Set | Voice before | Voice after | Known answers | Model calls |
| --- | --- | --- | --- | --- |
| telli | nothing | one candidate: "thoughtful, relevant, meaningful", with its sentence from the story page | 4 of 5 hold | 22, none failed |
| Deutsche Bahn (documents only) | nothing | nothing, as it must be: no text was read from the 11 PDFs | 4 of 4 hold | 29, none failed |
| Zalando | nothing | **not shown**: the run was incomplete (below) | the repo keeps the earlier full run: 2 of 5 | not kept in that run |

- **telli, end to end.** In the app the candidate shows under "Rules your guide states" as "your tone of voice:
  thoughtful, relevant, meaningful, from: …". After "Confirm", `identity.tone_of_voice` holds the three words with
  status `confirmed`, and nothing was added to the presentation rules. The front page's headline "Every customer
  call, handled by AI." was read as a tagline.
- **telli, the one known answer that does not hold: the text colour.** The run reports `#FFFFFF` (as an open,
  parked question) where the brand kit declares Brand black `#252525`. telli's pages are dark, and the analysis
  takes the text colour of a dark page. This is not from steps 0 and 1 (page labels and the evidence code are
  unchanged); the score made it visible. It needs a look of its own.
- **Zalando, incomplete.** The brand portal refused 7 of the 9 web pages in the full run, and both voice pages
  when they were asked for alone a few minutes later. Its README warns that it does this. So whether the voice
  page and the writing style manual are now read is **not shown on Zalando yet**; it is shown by the tests
  (the labelling case is in `tests/extraction/voice.test.ts`) and on telli. What the partial run did show: the
  tagline is no longer the news headline. "Zalando and DFB kick off a five-year partnership" was read as news
  and is listed under `onboarding.tagline_candidates`. To finish: set `EXAMPLE_SET=zalando`, run
  `npm run example:local` when the portal answers, then `npm run score -- zalando`.

Two mistakes the real runs found, both fixed and now covered by tests:

- **telli:** the brand kit sits on the marketing site (`telli.com/brand-kit`), which made the front page count as
  part of a guide. The model then took "intuitive" from a product feature, and "clean" and "approachability" from
  sentences about the logo. Now a guide on a marketing site only extends to its own section, and a sentence can
  carry a voice word only where the company speaks of itself and not about its logo, colours or typefaces. Nouns
  are dropped.
- **Zalando:** a sentence that mentions "our audiences" in passing was taken for the audience. Now the sentence
  must name who the brand speaks to ("we write for …", "our customers expect …").


### Design systems that look like the documents (28 Nov 2026, later)

The pictures of the design systems were wrong, and most of what was wrong was not in the drawing but in the
values under it. Three readings of the sources were corrected; each has a test in
`tests/extraction/design-systems.test.ts`.

- **telli came out dark, with black invoices.** The text colour finding above is the same fault. telli's
  brand portal is dark; its website is cream and its contracts are on white paper. The analysis let the three
  portal pages decide and gave paper documents no say at all, because a PDF's white page is not a shape in the
  file. Now a guide's own page only decides when no website and no document shows a page, and every page of a
  PDF or office file that paints no large background counts as one light page. Result on the stored telli
  session: text `#252525` (the declared Brand black), background `#FCFAF5`. The known answer for the text
  colour should now hold; **not shown by a fresh end-to-end run**, because telli.com has no stored brand scan
  and a run would spend a Firecrawl credit. It was checked with `npm run reanalyze`, which runs the measuring
  code again over a stored session without any model or network.
- **Deutsche Bahn came out pink.** Every button on its sites is filled with `#EC0016`, and the stylesheet hint
  said so. That red was folded into the `#ED1C24` of older PDFs, lost the hint, and a pale pink form background
  (`#FBD9C9`, one PDF, a lot of area) led the reds. Now a hinted colour is the one others are folded into, and
  a fold keeps the hint. Result: `color.primary` is `#EC0016`.
- **Safety net in the design system itself.** A brand whose pages really are dark on screen still does not
  print letters on black: unless its own PDFs are mostly dark, print formats get white paper, the brand's own
  dark colour as ink and a light tint of it as surface, each marked as worked out. Screen formats keep the
  screen's colours.

Also new in each design system file: `logo` (the mark for light and for dark backgrounds, the colour each crop
carries, and where the brand's own documents put it) and `examples[].page_images` (the first pages of the
owner's own example, to hold the design against).

Not done: the example outputs under `local-examples/*/output/` are from before these changes.
