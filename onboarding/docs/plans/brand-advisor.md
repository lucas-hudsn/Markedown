# Plan: an advisor for companies that have little or no brand material

Branch `onboarding-v3`, written 28 Nov 2026. **A plan only: no product code was changed for it.**

It answers this part of the owner's notes: "For smaller companies they might not have a lot so we can help them:
check their size, if small and they dont have much or nothing found say that and go through design.md files that
are used the most, ask what is liked etc, kind of be an advisor on the brand; we can use an Agent for that helping
them with branding idea iterating. u like this? u like that?"

Paths are relative to `onboarding/` unless they start with `platform/`, `presentation/`, `research/` (the repo's
research folder) or an absolute path. Every code reference was opened tonight. Other agents are editing
`engine.ts`, `types.ts`, `cards.tsx`, `page.tsx` and `master-brand.ts` at the same time, and `engine.ts` moved by
about 25 lines while this was written: where a line number is off, the function name is right.

## Summary (half a page)

**The problem.** A company that gives onboarding nothing, or one web page, gets a brand file that says "not found
yet" for most fields (`wrapUp`, `src/lib/engine.ts:1152-1171`). That is honest. What follows is not: the
generator fills each gap with its own stock values, a blue `#3B82F6` and Inter
(`presentation/src/models/brand.py:47-53`, `:227-228`). The owner chose none of it.

**The idea.**

1. **Say it.** Code counts nine signs of a thin brand in fields the session already holds. The guide says what it
   found, what it did not, and offers help: "I found little", never "you have little". Size is named only with
   the sentence it comes from.
2. **Let the owner react.** Three directions, then pairs that differ in one thing, then one complete starter
   system (colours with checked contrast, two free typefaces, voice words with example sentences, the documents
   to start with), changed by talking: "warmer", "less corporate".
3. **Keep what is theirs.** What was measured in the company's own material, such as its logo's colour, is fixed.
4. **Mark it.** A proposal enters the brand file's fields only when the owner takes it, with the new status
   `chosen`, never `measured`.
5. **No free agent.** The loop is code (`engine.ts:1-4`). A local model only picks from lists.

**About "the DESIGN.md files that are used the most".** Counted tonight: the 25 most copied files in the dataset
are write-ups of other companies' looks (Apple in 208 repositories), almost half of the unique files come from
one generator, and the dataset is for academic use only. So no look is taken from a file. The dataset decides
which axes the advisor works on and the order of the directions; the directions are written by us and their
values are computed from the owner's own colour and public rules.

**Phases.** 1: detection, the sentence and three directions as A, B, C (one night, no model call). 2: pairs, a
preference model, the starter system, "Use this" (2 days). 3: talking (2 days). 4: the other apps (1 to 2 days).
First step: 1a, detection and the sentence, about 2 h. **Nothing here was tried live:** the shared server's
session store was down tonight.

## What happens today

- **The guide is a fixed script.** Company, files, document plan, decisions, brand file. Each model answers inside
  a fixed schema and gets no tools (`engine.ts:1-4`; `sparkChat`, `src/lib/spark.ts:249-325`). `hear` sends a
  spoken answer to one handler per step (`engine.ts:1192-1206`).
- **A session without sources ends at once.** `continueFromUpload` goes on without files (`engine.ts:1367-1391`),
  and `wrapUp` says "I have measured nothing yet … colours, typefaces and logo are marked not found yet"
  (`engine.ts:1161-1170`). Of the result cards the page then shows only the brand file, with a warning
  (`src/components/cards.tsx:627-634`; `nothing_measured`, `src/lib/master-brand.ts:363-367`). The sample slide
  and the design systems stay away, because they need at least one measured value
  (`src/app/page.tsx:368-372`).
- **The brand file never invents.** "Nothing is invented: no tagline, mission, tone of voice or logo comes from a
  model" (`master-brand.ts:5-9`). A missing value is `null` with status `not_found` (`master-brand.ts:25-38`).
  Four colour fields are closed by fixed rules and marked `derived` (`master-brand.ts:116-131`).
- **Company size is not in the session.** `Company` holds name, website, summary, sector and the web research
  (`src/lib/types.ts:28-48`). The research keeps Tavily's answer cut to 600 characters, up to 5 results with 400
  characters each, the first 900 characters of the company's front page and up to 2 brand pages
  (`src/lib/tavily.ts:116`, `:126`, `:134`, `:138`, `:88`). The search asks what the company does, not how big it
  is (`tavily.ts:108`). The number of results is capped at 5, so it says nothing about size.
- **A pick that is not a measurement already has a place.** Card 6 lets the owner swap a value in one document.
  It is stored apart from the tokens (`session.design_overrides`, `types.ts:261`) and the design system marks it
  `chosen` (`src/lib/design-system.ts:181`). That card may only offer what the sources show: "Nothing is typed in
  and nothing is made up" (`src/lib/design-overrides.ts:3-5`). The advisor needs the same honesty and a wider
  source of values.
- **The pieces for "this or that" exist.** A colour question draws the same sample slide twice with one value
  swapped (`OptionTile`, `cards.tsx:349-384`; `Slide`, `src/components/proof.tsx:70-111`). The slide is drawn in
  the browser from ten values, with no model and no request (`proof.tsx:3-5`, `BrandTheme` `:11-22`). A document
  picture is drawn from a design system file (`DocPicture`, `src/components/doc-picture.tsx:1118`), and building
  design systems has no side effect (`buildDesignSystems`, `design-system.ts:626-629`), so a proposal can be
  previewed on a copy of the session.
- **Downstream, a gap becomes somebody else's default.** The generator replaces `not_found` colours with companions
  it computes (`presentation/src/models/brand.py:1816-1837`), and its typeface fields default to Inter and Plus
  Jakarta Sans (`:227-228`). The v2 export marks such values `defaulted` (`src/lib/master-brand-v2.ts:27`,
  `:66-69`). For a thin brand that is most of the file.

## What stays as it is

- **Code measures, models pick from lists** (`docs/plans/extraction-v2.md:67-69`). The advisor adds a third
  kind of value, "proposed by code from a rule, chosen by the owner". It adds no fourth kind, "said by a model".
- **Only a human answer changes the brand** (`engine.ts:4`). A proposal that nobody took is not in the contract
  fields.
- **Measured values win.** The advisor fills roles that have no token. It never replaces one.
- **`session.tokens`, `session.questions` and `session.rules` keep their meaning.** `reanalyze` rebuilds tokens
  and questions from the stored measurements on every new source (`engine.ts:842-853`), so advisor data cannot
  live there. It gets its own field.
- **The team contract keeps its shape.** Same keys, same types. One new status word and one new block under
  `onboarding`.
- **No new npm dependency.** Phase 2 adds font files (see "Open questions").

## What the DESIGN.md dataset can and cannot give

The repo already holds two studies of it: `research/spark/04-designspecs-census.md` and
`05-designspecs-utility.md`. Their numbers are used below and not measured again. Three things were counted new
tonight for this plan, over `dataset/repositories.jsonl`, `files.jsonl` and `contents.jsonl` (two Python scripts,
standard library only, printing counts and nothing else; not in the repo).

**What it contains.** 36,906 `DESIGN.md` files from 15,794 public repositories, 17,240 different contents
(`DesignSpecs/README.md:14`). Each has a YAML header with colours, typography, spacing and corner radii. It is a
screen dataset: no file sets a size in points (`research/dossier/10-designspecs.md:5-9` in the hackathon folder).
53 % of the files are copies of about 2,750 catalogue and template files, another 28 % are exports of one
generator (`04-designspecs-census.md:8`). About 6,700 contents describe a repository's own product, and 465 of
those pass a strict quality bar (`04-designspecs-census.md:10`).

**How popularity can be ranked, and what each way really ranks** (counted tonight):

| Measure | Result | What it ranks |
| --- | --- | --- |
| Stars of the repository | median 0, 90th percentile 2. 537 repositories have 10 or more, 160 have 100 or more, 51 have 1,000 or more | the software project (Langflow, Ant Design), not its design file |
| Copies: the same content in many repositories | 842 contents sit in 2 or more repositories, 185 in 20 or more. The top 25 are all named "X-design-analysis" for a real company. Contents named after another brand are 746 of 17,233, but 9,922 of 32,368 content-in-repository pairs (30.7 %) | one catalogue of other companies' looks, vendored by skill packs. For each brand about 95 % of the files are one catalogue file (`04-designspecs-census.md:95`) |
| How often a combination of properties occurs, one vote per content | see the next table | looks, not files. **This is the one to use** |

**Which looks recur.** Share of unique contents; the second number leaves out the generator's files.

| Axis | Shares |
| --- | --- |
| Page | light 69 % / 75 %, dark 31 % / 25 % |
| Lead colour, temperature | cool 58 % / 53 %, neutral (black, grey) 23 % / 27 %, warm 19 % / 20 % |
| Lead colour, strength (OKLCH chroma) | quiet 46 % / 38 %, middle 29 % / 25 %, loud 25 % / 37 % |
| Heading typeface | sans 86.5 % / 87.3 %, serif 11.6 % / 10.3 %, monospace 1.9 % / 2.5 % |
| Corners | round (over 8 px) 56 % / 49 %, soft (3 to 8 px) 41 % / 45 %, sharp 3 % / 6 % |
| Most common combinations | light, cool, sans, round with a loud, middle or quiet lead colour: 10 %, 9 % and 8.7 %. Light, black-and-white, sans: 10 %. First warm one: 3.3 %. First with a serif heading: 2.3 % of the files not from the generator |
| Words in the opening section (16,487 contents not named after a brand) | precise or clinical 42 %, technical 38 %, calm 37 %, warm 32 %, minimal 31 %, bold 22 %, corporate 22 %, editorial 21 %, friendly 14 %, natural 12 %, playful 5 %, hand-made 5 % |
| Typefaces | Inter is the heading face in 3,220 of 14,887 contents and the body face in 5,719, more than the next ten body faces together (4,081). Then Plus Jakarta Sans, Geist, Space Grotesk, Hanken Grotesk, Playfair Display, Manrope |

**What that means for the advisor.**

- **The axes are real.** Temperature, strength, serif or sans, corners and density are the properties these files
  differ in. They become the advisor's axes.
- **The common end is very common.** A light page, a cool colour, a sans typeface and round corners is what one
  generator and thousands of app projects produce. The census calls it "what a generic AI theme looks like"
  (`04-designspecs-census.md:256`). A small bakery that gets exactly that has been given nothing. So the three
  directions are spread over the axes on purpose, and only one of them is the common one.
- **The files do not say what people like.** They are app interfaces written, mostly by agents, for coding agents
  (26 % are for AI or chat products). Nobody rated them. The earlier study puts "colour suggestions" and "font
  suggestions" on its list of uses to ignore (`05-designspecs-utility.md:289`).
- **Sector adds nothing.** "The 5 sectors barely differ" (`research/designspecs/sector-priors.json:3` in the
  hackathon folder), confirmed with 18 keyword groups (`05-designspecs-utility.md:110`). A list of looks per sector
  cannot come from this data.
- **Popular is not legible.** The dataset's own linter warns about contrast in 11,615 of 36,906 files
  (`DesignSpecs/dataset/statistics.json`, `warning_rules`). 18 % of hand-written files set white text on a colour
  where it fails 4.5:1 (`05-designspecs-utility.md:136`). Every pair the advisor proposes is computed and checked.
- **Rules worth taking.** How a second text colour, a hairline, a surface and the text on a colour follow from
  the main values, with how often each rule holds in real files (`05-designspecs-utility.md:132-151`). And: half
  of the hand-written systems have no secondary and no accent colour at all (`05-designspecs-utility.md:124`).

**Licences.** The dataset "can only be used for academic purpose" (`DesignSpecs/README.md:64`). 70 % of the
contents come from repositories with no licence, which grants no right to reuse
(`04-designspecs-census.md:237-238`). A permissive licence covers a file's text, not the trade marks of the
company it describes (`04-designspecs-census.md:243`). The rules that follow:

1. No file, no palette and no font pairing of the dataset goes into the product, a fixture or a preview.
2. No direction is named after, or built to look like, a real company. The advisor never says "like Linear".
3. What the product holds from the dataset is the choice of axes and the order of the directions. The values come
   from the owner's material, WCAG 2.2 and OKLCH arithmetic. Whether even counts from an academic-only dataset may
   steer a commercial product is an open question the earlier study already raised
   (`05-designspecs-utility.md:295-297`); see "Open questions".
4. When the team wants to look at good real systems while writing the directions, it reads them in their own
   repositories. The census lists 133 quality files under MIT or Apache-2.0 (`04-designspecs-census.md:242`).
   A list of references (repository, commit, licence) may sit in `research/`; contents may not.

**A short list per sector, prepared ahead of time.** Since the data has no sector signal, it is prepared by hand
and said to be that: `data/advisor-directions.json` holds six directions and, for five groups of the 21 taxonomy
sectors (`data/document-sets.json`), which three to show first, each with one line of reasoning marked as our
judgement. From the first real onboardings on, the picks are counted per sector group in our own store. That
count is a popularity ranking we own, about the right people, and it replaces the hand-made order once a group
has about 30 picks.

## 1. Detecting a thin brand, honestly

### The signs

All nine are read from the session as it is today. New pure file `src/lib/advisor/thin.ts`, without Node imports,
so the page can use it too. The one number that is not on the session, the text length of a PDF, is passed in by
the caller (`loadMeasurement`, `src/lib/store.ts`).

| # | Sign | Read from | Thin when |
| --- | --- | --- | --- |
| T1 | No brand guide among the sources | `SourceFile.labels[].doc_type` and `guide_text` (`types.ts:63`, `:86`) | no source is labelled `brand-guideline` and none was read as `guide` or `guide-site` |
| T2 | No value stated in writing | `SourceFile.stats.declared` (`types.ts:80`), `Token.declared` (`types.ts:155`) | the sum is 0 |
| T3 | Few independent sources | `session.files`, grouped as `analyze.ts` groups them: all pages of one website are one source (`origin`, `src/lib/analyze.ts:657`) | fewer than 3 |
| T4 | Little text | web: `SourceFile.bytes` is the page's text length (`measurePage`, `engine.ts:343`); files: `Measurement.text` (`src/lib/measure.ts:72`) | under 6,000 characters, about 1,500 tokens: what one local model call can read (`extraction-v2.md:77`) |
| T5 | No brand colour | `session.tokens` (`types.ts:146`), `isNeutral` (`src/lib/color.ts:114`) | no colour token that is not black, white or grey |
| T6 | No typeface of its own | the tokens `font.heading`, `font.body` | none, or only a face every computer or template ships (Arial, Helvetica, Times New Roman, Calibri, Segoe UI, Roboto, a system stack). The census names this check (`04-designspecs-census.md:257`) |
| T7 | No logo | `SourceFile.logo` (`types.ts:92`) | no source has one |
| T8 | No voice | `session.voice` (`types.ts:259`) and voice candidates among the rules (`voiceCandidateRules`, `engine.ts:533`) | no tone word, no audience, no candidate |
| T9 | No story line | statements code found under "Mission", "Values", "Tagline" (`findDeclared`, `measure.ts:579`); a front-page headline read as a tagline (`SourceFile.headline`, `types.ts:89`) | none |

### The threshold

```
T1 and T2 must both hold. With a guide or with values stated in writing, the normal path has what it needs.
Then count T3 to T9:
  7 of 7 and no token at all   level "empty"    today's "I have measured nothing yet"
  4 or more                    level "thin"     the advisor is offered
  1 to 3                       level "partial"  no offer; the gaps are listed as today (a gap mode comes in phase 4)
  otherwise                    level "enough"
```

Checked against the three stored example runs (`local-examples/*/output/`): telli has 4 guide pages and 26 stated
values, Zalando has 8 guide pages, so both fail the gate and are "enough". Deutsche Bahn's documents-only run
passes the gate (no guide, nothing stated) and shows 2 of the 6 signs that can be read from the stored output
(no voice, no story; T4 is not in it); it has 11 sources, a red, its typefaces and a logo. Level "partial": no
offer. That is the wanted result for all three.

**"4 of 7" is a first guess.** It has not been tried on a real small company. The tests in section 5 fix what it
must say for eleven constructed sessions; five to ten real runs should move it.

The gate is evidence, not size. This matches the sibling plan (`docs/plans/brand-variants.md`, "A small company"):
a large company whose site refused the browser can look thin too, and a ten-person studio with a brand guide is
not thin.

### Company size

Size changes two things only: one sentence of the guide, and which documents the starter system puts first. It
never opens or closes the offer.

- **Phase 1:** code searches the research text the session already holds (`company.research.answer` and
  `sources[].snippet`, `types.ts:38-47`) for a head count or a founding year ("12 employees", "25 Mitarbeiter",
  "founded in 2019", "seit 1987"). A hit is stored with the sentence and the address it stands in. No hit: size is
  unknown and the guide does not mention it. Expect "unknown" often, because the search does not ask for it.
- **Phase 3:** the words "employees, founded" are added to the search query (no extra credit), and the fast model
  points at the sentence that names the size and picks a band from a list. Code keeps the answer only if the
  number stands in that sentence. This is the method that already works for voice words (`checkQuotedVoice`,
  `src/lib/guide-rules.ts:640`).
- **Bands:** under 10, 10 to 49, 50 to 249, 250 and more (the EU's size classes for companies).
- New optional field: `Company.size?: { band: "micro" | "small" | "medium" | "large"; employees?: number;
  founded?: number; quote: string; source: string }` (`types.ts:28`).

### What the guide says

Three rules: say what was found before what was not; say "I found", not "you have"; name a size only with where it
comes from.

| Case | The guide says |
| --- | --- |
| Thin, size known | "Here is what I have: your front page, with a logo and one colour, `#B4532A`. I found no brand guide, no document and nothing about how you write. One of the pages I read says you are a team of twelve; most companies of that size have never written their brand down. I can help you build the rest. I show you a few directions and you tell me which is more you. Your logo and your colour stay as they are. Shall we?" |
| Thin, size unknown | the same without the third sentence |
| Empty | "I have nothing to measure yet. I can still help you get to a first brand: I show you a few directions and you react. Or add a file or a web page first, then I start from what is yours." |
| Thin, but a page could not be read, or the company is known to be large | "I found little, and one reason is that I could not open `<site>`. If you have a brand guide, drop it in. If you want, I can also help you build a starting point." The offer is a link, not the main button |
| The owner says no | "Fine. Your brand file lists what is missing. Say 'help me with the brand' whenever you want." |

`wrapUp` is where the guide ends a session and where it already says "I have measured nothing yet"
(`engine.ts:1152-1171`). The offer is added there, so the brand file is ready either way and the advisor is an
extra, not a gate. The page's own warning for an empty file (`cards.tsx:627-634`) gets the same offer as a button.

## 2. The advisor

### Axes

Seven axes, each from one end to the other. Five are visual and come from the table above; two are for the voice.

| Axis | From | To | What it changes |
| --- | --- | --- | --- |
| `temperature` | cool | warm | the tint of paper and ink; the hue offered when the company has no colour |
| `letterform` | sans | serif | the heading typeface |
| `density` | airy | dense | body size, line height, margins, space between blocks |
| `volume` | quiet | loud | how strong and how large the colour is, heading weight, whether there is an accent colour |
| `corners` | sharp | round | corner radius of boxes, buttons and pictures |
| `address` | formal | casual | how the company speaks to a reader |
| `energy` | matter-of-fact | lively | how the sentences move |

Light or dark page is left out. Paper is light: print formats already get white paper even for a brand whose
screens are dark (`design-system.ts:198-203`), and the documents on a small company's plan are paper.

### Directions, prepared ahead of time

`data/advisor-directions.json`, written by hand. A direction is a name, one line of description, a setting on the
seven axes and a typeface pairing. It holds **no colour values**: those are computed per company.

| Direction | Setting | Which recurring family it stands for |
| --- | --- | --- |
| Clear | cool, sans, airy, quiet, soft corners, formal, matter-of-fact | the most common one in the data: light, cool, sans |
| Plain ink | black and white, sans, airy, quiet, sharp | light and neutral, 10 % |
| Bold | sans, dense, loud, round, casual, lively | a loud lead colour, 25 to 37 % |
| Warm | warm, sans, airy, middle, round, casual | warm lead colours, 19 % |
| Editorial | warm, serif heading, airy, quiet, soft, formal | serif headings, 10 to 12 % |
| Workshop | cool, sans, dense, quiet, sharp, matter-of-fact | the "technical, precise" wording, about 40 % of openings |

Three are shown first. Without a sector order: Clear, Editorial, Bold. Between them six of the seven axes appear
at both ends (corners only from soft to round), so one pick says a lot, and only one of the three is the common
look.

### What is fixed: the company's own material

Before anything is shown, `constraintsOf(session)` collects what the sources give.

| From | Becomes | Also settles |
| --- | --- | --- |
| A colour token that is not neutral (`color.primary`, else `color.accent`, else `color.secondary`; the order `resolveColors` uses, `design-system.ts:220-225`) | the lead colour, exactly as measured | `temperature` from its hue and `volume` from its chroma (`hexToOklch`, `color.ts:100`): known, not asked |
| The logo's own colour. **Not stored today:** `SourceFile.logo` keeps the crop, its tone and the colour behind it (`types.ts:92-104`), not the colour of the mark. New: read it from the stored crop (`<fileId>-logo.png`, `engine.ts:460`) with `flatColorsOfPicture` (`measure.ts:423`), leaving out the background | the lead colour when there is no colour token | the same two axes |
| A measured typeface that is not a system default | heading or body face, as measured | `letterform` |
| Text and background colours, if measured | ink and paper | nothing |
| The logo itself | drawn in every preview, as the sample slide does today (`proof.tsx:54`, `:83-85`) | nothing |

A fixed value is never changed by an answer or by "warmer". If the owner asks for a change that would need it,
the guide says so: "Your orange stays, it is from your logo. I can make the paper and the second colour warmer."
If a fixed value cannot do a job (a yellow that reaches 1.6:1 on white), the advisor does not bend it. It uses it
for areas with dark text on top, and says why.

### Learning the preferences: a small explicit model

New pure file `src/lib/advisor/preference.ts`.

- **What is believed.** For every axis that is not fixed, the owner prefers one end or the other. With n open axes
  there are 2^n possible owners, at most 128. The model is one weight per possible owner, starting equal. That is
  the whole model: an array of at most 128 numbers on the session, and the chance that the owner prefers the
  "to" end of an axis is a sum over it.
- **An answer.** Every weight is multiplied by how likely that owner was to give this answer, then the weights
  are scaled to sum 1. For a pair that differs in one axis, an owner picks the side on their end with 0.8, the
  other with 0.2. The 0.2 is the answer noise `BUILD_PLAN.md:318` assumes; nobody has measured it for pictures
  (`research/dossier/02-elicitation.md:22`). For a pick among three directions, each direction is scored by how
  many axes agree with that owner, at the same noise.
- **"Both are fine"** leaves the weights as they are and sets that axis to the middle. **"Neither"** also leaves
  them: the pair said nothing about this axis, something else on the slide was wrong. The guide then asks "what
  bothers you?" and from phase 3 that answer is understood.
- **Which pair next.** Pairs differ in exactly one axis, everything else is the current best setting. That is the
  rule the decision cards follow (`BUILD_PLAN.md:320`, one token swapped), and it lets the guide say why it asks.
  The most informative pair is the one for the axis the model is least sure of, weighted by how much that axis
  changes a document. It is the same shape as the priority of today's questions: role weight × how undecided ×
  how visible (`questionPriority`, `analyze.ts:646-655`). Fixed axes are never asked. Left and right are swapped
  at random and the side is stored (`BUILD_PLAN.md:320`).
- **No pair with a broken side.** Both sides pass the contrast checks before they are shown
  (`02-elicitation.md:57`). If one end of an axis cannot pass with the owner's colour, that axis is not asked and
  the guide says which end it took and why.
- **When to stop.** After one answer on every open axis, or after 8 questions, whichever comes first. Then the
  complete proposal is shown.

**Why stop so early.** Simulated tonight with invented owners who answer wrongly one time in five: after the
three-direction pick and one pair per axis (8 questions for 7 axes), 82 % of the axes are right, and for 64 % of
owners at most one axis is wrong. With two axes fixed by the company's own material: 89 %, and 84 % of owners
with at most one wrong, in 7.3 questions on average. Asking every axis twice (15.5 questions) only reaches 91 %.
The three-direction pick by itself adds about 2 points. So pairs get most axes right and more pairs buy little.
What fixes the last wrong axis is the whole proposal on a document, where the owner sees it and says "less
corporate". The pairs find a starting point; the proposal and the talking finish it. Published work points the
same way, on simulated users: a prior over the population does most of the work and five questions add 4 to 6
points (`02-elicitation.md:50`). The numbers above are arithmetic on an assumed noise, not a result with people.

### Pairs with live previews

Reused, not rebuilt:

- **The layout.** Two option tiles with a key, a picture and a line of text, as in card 4 (`.opts`, `.opt`,
  `src/app/globals.css:272-281`; `OptionTile`, `cards.tsx:349-384`). The answers are the same four: A, B, both,
  neither (`DecisionCards`, `cards.tsx:417-426`), and the same spoken forms are understood by code
  (`quickChoice`, `engine.ts:1327-1336`).
- **The slide.** `Slide` draws a theme (`proof.tsx:70`). A proposal becomes a theme by overlaying its values on
  `themeFromSession` (`proof.tsx:39-56`), which keeps the real logo. Two things have to change in `proof.tsx`:
  - its body line says "Colours, type and logo exactly as they were found in your sources" (`proof.tsx:94`).
    Under a proposal that is false. `Slide` gets an optional `copy` and the advisor passes "A proposal. Only your
    logo and your orange are from your sources."
  - corner radius, heading weight and spacing are fixed numbers in it (`proof.tsx:92-97`, `:104`). To show
    `corners`, `density` and `volume`, `BrandTheme` gets three optional fields whose defaults are today's
    numbers, so every existing caller draws the same picture. Until then (phase 1) directions differ on the slide
    in colours and in serif or sans only, and the card says so.
- **The typeface.** When a face is not installed, the slide already draws a stand-in of the same kind and says
  so (`proof.tsx:60-64`, `useMissingFonts` `:114-130`). Phase 1 relies on that. Phase 2 ships the font files.
- **The document.** From phase 2 the proposal is also shown on the owner's first planned document, usually the
  offer. The server builds design systems from a copy of the session whose tokens are the proposal
  (`buildDesignSystems`, `design-system.ts:626`) and the page draws the result with `DocPicture`
  (`doc-picture.tsx:1118`). Card 6 builds its alternatives the same way (`design-system.ts:643-649`).
- **Voice pairs** are two sentences that differ in one voice axis (`BUILD_PLAN.md:320`). They come from a
  hand-written table of three everyday lines (the first line of an offer, a payment reminder, a social post) in
  the four voice corners, with the company's name and the document filled in by code. Example for `address`: "Thank you for
  your enquiry. Please find our offer attached." against "Thanks for getting in touch! Here is our offer." No
  model writes them, so nothing can be invented and nothing waits.
- **The colour question,** only when the company has no colour at all: one row of seven hue anchors, drawn on
  the slide. It is the one choice that cannot be reduced to an axis, and the most personal one.

Advisor pairs are **not** `Question`s. A `Question` is about one token with two measured candidates
(`types.ts:172-189`), it is rebuilt on every analysis (`engine.ts:842-853`), and the side not taken goes on the
brand's "avoid" list (`master-brand.ts:310-315`). A proposal the owner passed over is not a value their documents
must avoid. Pairs live in `session.advisor.pairs`.

### The starter system

New pure file `src/lib/advisor/starter.ts`, with the colour arithmetic in `src/lib/advisor/palette.ts`.
`buildStarter(setting, constraints, company)` returns a complete system. Every value carries the rule that made
it and its inputs.

**Palette, with contrast checked.**

| Role | Rule | Check |
| --- | --- | --- |
| Lead colour | the measured one; else the logo's; else the hue the owner picked, at a chroma set by `volume` | at least 3:1 on paper to be used for headings or lines; below that it is used for areas only |
| Paper and ink | near-white and near-black with a trace of hue: warm or cool by `temperature`. Among real tinted papers 47 % share the lead colour's hue (`05-designspecs-utility.md:147`) | ink on paper at least 7:1 |
| Second text colour | ink moved 38 % of the way to paper, then raised until it passes (`05-designspecs-utility.md:144`; today's `mutedText`, `master-brand.ts:438-446`) | 4.5:1 on paper |
| Surface, hairline | 0.03 lightness from paper; the hairline 88 % of the way from ink to paper (`05-designspecs-utility.md:145-146`) | surface differs visibly from paper |
| Accent | quiet: none, the lead colour is repeated, as the brand file does today (`master-brand.ts:119-120`) and as half of real systems do. Loud: a second hue at the same strength | at least 10 ΔE00 from the lead colour (`SHADE_APART`, `analyze.ts:47`) and 3:1 on paper |
| Text on a colour | white if it reaches 4.5:1, else near-black (`05-designspecs-utility.md:136`; `onColor`, `master-brand.ts:264-270`) | 4.5:1, computed, never assumed |

A pair that fails is repaired by code: lightness moves in small steps in OKLCH until the pair passes. A fixed
value is never moved; its partner is. The colour module needs one function it lacks, OKLCH back to hex
(`color.ts:100-116` has only the other way), written in the new file.

**Type pairing with free typefaces.** A short hand-made list, two pairings per combination of `letterform` and
`volume`, eight in all. Candidates: Inter, Public Sans, IBM Plex Sans, Manrope, Space Grotesk and Source Sans 3
for sans; Source Serif 4, Newsreader, Fraunces and Playfair Display for serif. All are among the faces most used
in the dataset, and I believe all are published under the SIL Open Font License: **check each licence file
before a font is put in the repo.** Inter is offered in one direction only; a system where it is the only face
is the mark of a default. A measured typeface is kept and only the other role is proposed. Every face must have
ä, ö, ü, ß and €. Sizes, weights and line heights come from the format catalogue as today
(`typography`, `design-system.ts:333`), scaled by `density`.

**Voice words with example sentences.** Three words per voice corner from a fixed list (formal and
matter-of-fact: "precise, plain, reliable"; casual and lively: "warm, direct, upbeat"; and the two between),
with the three example lines in that corner. On "Use this" the words go to `identity.tone_of_voice` with status
`chosen`.

**Document set.** The plan the owner confirmed stays (`buildDocumentPlan`, `src/lib/taxonomy.ts:98-146`). The
starter system only says where to begin. For a company in the smallest band or with no document at all: offer,
invoice and email signature, three of the five core types (`data/document-sets.json`, `core`), and the rest "when
you need them".

### Iterating by talking

The proposal is on the page: slide, offer, palette with its contrast figures, typefaces, voice. The owner talks.

1. **Code first.** A table of plain words per axis: warmer, cooler, bolder, calmer, rounder, sharper, more space,
   tighter, serif, friendlier, more formal, livelier, "back", "undo", "use this". The way on never depends on a
   model, as on card 2 (`meansGoOn`, `engine.ts:1342-1345`).
2. **Else the fast model picks from a list.** It gets the sentence and the axes with their two ends, and answers
   in a schema: up to two moves (axis, towards which end) and an intent (`adjust`, `accept`, `undo`, `restart`,
   `other`, `unclear`). "Less corporate" has no axis of its own. The model may pick up to two of the axes on
   which the proposal now stands at the corporate end (cool, quiet, formal). It gives no value and no word of its
   own, as `hearDecision` does today (`engine.ts:1298-1324`).
3. **Code moves** the setting one step on those axes, rebuilds the system, checks it, and the guide says exactly
   what changed: "Less corporate: I made the paper warmer and the voice more casual. Better, or back?"
4. **Before and after are a pair.** A is what stood, B is the change. The answer is one more answer for the
   preference model. "Back" restores A.
5. **`other`** falls through to the normal handler, so "here is our website" still works in the middle of it.
6. **"Use this"** takes the proposal (section 3). After three changes without it the guide offers it once.

## 3. Honesty: proposed and chosen, never measured

**Three states of an advisor value.**

| State | Where it is | In the contract fields? |
| --- | --- | --- |
| Shown in a pair | `session.advisor.pairs` | no |
| In the current proposal | `session.advisor.proposal`, exported as `onboarding.advisor.proposal` | no. The field stays `null` and `not_found` |
| Taken with "Use this" | `session.advisor.accepted` | yes, with status **`chosen`** |

**One new status.** `FieldStatus` (`master-brand.ts:25-38`) gains `"chosen"`: "proposed by the onboarding
advisor from a rule and picked by the owner; no source shows it". It is not `confirmed`, which means the owner
chose among values that were measured (`master-brand.ts:26`). It is not `derived`, which means a rule filled the
field and nobody was asked (`master-brand.ts:37`). The design systems already use the word for a value picked by
hand (`design-system.ts:181`).

**How a chosen value is read.** The brand file, the design systems and the sample slide look a token up by its
path (`master-brand.ts:45`, `design-system.ts:175`, `proof.tsx:40`). At each of the three, when there is no
token, the accepted proposal is asked through one small function, `advisorValue(session, path)`. A token always
wins. So:

- a source added later that measures the role takes it back. The guide says so ("I now measured a text colour
  in your invoice. It replaces the one we chose together, which I keep on file"), and the chosen value moves to
  `onboarding.advisor.superseded`. Phase 4 turns that into a question: measured against chosen.
- nothing in `analyze.ts` changes, and no advisor value is ever an `Evidence` row or a `Token`.

**What the brand file says.**

```json
"onboarding": {
  "advisor": {
    "note": "Fields marked chosen in field_status were proposed by the onboarding advisor and picked by the owner. No source shows them. They are decisions, not measurements.",
    "why_offered": { "level": "thin", "signs": ["no brand guide", "one source", "no voice", "no story line"], "found": ["logo", "colour #B4532A"] },
    "kept_from_sources": [{ "field": "visuals.colors.primary", "value": "#B4532A", "status": "measured", "from": "logo on example-roastery.de" }],
    "answers": [{ "pair": "direction", "shown": ["clear", "editorial", "bold"], "choice": "editorial", "via": "click" },
                { "pair": "axis:corners", "shown_left": "B", "choice": "A", "via": "voice", "heard": "the first one" }],
    "profile": { "temperature": "fixed by your colour", "letterform": 0.8, "corners": 0.2 },
    "fields": { "visuals.colors.background": { "value": "#FBF8F3", "rule": "paper.tint.v1", "from": ["visuals.colors.primary", "axis temperature"], "chosen_by": "onboarding user", "chosen_at": "2026-11-28T22:14:00Z" } },
    "checks": [{ "pair": "text on background", "ratio": 14.2, "needs": 7, "passes": true }],
    "superseded": []
  }
}
```

The figures in `profile` are the model's belief that the owner prefers the second end of an axis, after noisy
answers. They are exported so that a reader can see how thin the basis is, and labelled as that.

**On the page.** The brand sheet and the design system list translate status words for the owner
(`WHERE`, `src/components/brand-sheet.tsx:50-63`; `STATUS`, `src/components/design-gallery.tsx:27`). Both get
"chosen with the advisor, not found in your sources". The counter on the sheet gets a third number next to
"confirmed by you" and "found in your sources".

**Rules.** "Use this" adds 1 to `rule_set_version`, as "Looks right" does (`confirmLooksRight`,
`engine.ts:885-899`). It writes no banned value and no bad example: the directions the owner passed over were
ours, not theirs.

**In the other apps.**

- **Platform: a leak to close first.** Its status type knows eight words (`platform/src/lib/types.ts:4-12`) and
  shows every other word as "Declared" (`platform/src/lib/brand.ts:134`). A chosen value would be labelled as
  stated in a source. Step 2c below (chosen values in the contract fields) must not ship before the platform has
  a tag for `chosen`. The same gap exists today for `derived` and `picked_by_model`.
- **Generator.** It reads `field_status` as free text (`presentation/src/models/brand.py:1685`) and replaces a
  value only where the status is `not_found` (`presentation/src/models/brand.py:1825-1837`). A chosen value is used as it is, which is
  the point: the owner's choice goes there instead of a stock blue.
- **v2 file.** Its statuses are a closed list (`master-brand-v2.ts:27`), so `chosen` has to be added there and
  in its schema (`research/spark/schema/master_brand.v2.schema.json`). Until then the v2 export of a chosen value
  must say `derived` with a note. That is wrong by one word and has to be on the phase 4 list.

## 4. Architecture in this codebase

### Where the loop lives

In the onboarding server, next to the guide, as code. Not in a model, and not in the generation engine.

- **Not a tool-calling model.** `sparkChat` sends one prompt with a JSON schema and no tools
  (`spark.ts:278-292`), and the README promises that every model call "must answer inside a fixed JSON schema and
  gets no tools" (`README.md:105`). An advisor that lets a local 9B model decide what to show next and with which
  colours would break "code measures, models pick from lists" exactly where the owner trusts it most.
- **Not the Agentic Engine.** `presentation/` runs a LangGraph workflow with Gemini and a set of design tools
  (`presentation/src/agents/tool_use_engine.py:1-17`) on another port (`config.agentEngineUrl`,
  `src/lib/config.ts:45`), and it is often not running: the brand file card has a message for that
  (`cards.tsx:617`). Onboarding's previews, its session and its promise of local models are here. The engine
  stays what it is, the reader of the result: every save already pushes the brand file to it
  (`notifyAgentEngine`, `master-brand.ts:497`; `POST /api/brand/sync`, `presentation/src/api/server.py:252`).
- **What "agent" means here:** a loop that looks at the state, picks the next most useful thing to show, and
  explains itself. The picking is the preference model. The model roles of `config.spark.models`
  (`config.ts:10-16`) are used like this:

| Role | Model | Job in the advisor | From |
| --- | --- | --- | --- |
| `fast` | `qwen3.5:9b` | understand a spoken answer; turn a wish into axis moves from a list; point at the size sentence | phase 1 (answers), phase 3 |
| `reason` | `qwen3.8:27b` | optional: rewrite the three example lines with the company's own product words, shown as "written by a model" | phase 3 |
| `vision` | `gemma4:12b` | none. A later option: say whether a rendered proposal looks crowded, as a labelled second opinion | not planned |

### The tools

Plain functions in `src/lib/advisor/`, all pure unless noted. If the team later wants a tool-calling agent, this
is its tool list as it stands.

| Function | Does |
| --- | --- |
| `thinBrand(session, textChars)` | the nine signs, the level, what was found and what was not |
| `companySize(company)` | head count or founding year from the stored research text, with its quote |
| `constraintsOf(session, logoColours)` | fixed values and the axes they settle |
| `directionsFor(company, constraints)` | the three directions to show, in order, with the reason |
| `updateBelief(belief, pair, choice)` | Bayes over at most 128 weights |
| `nextPair(state)` | the next one-axis pair, or null when it is time to propose |
| `buildStarter(setting, constraints, company)` | the complete system with a rule per value |
| `checkStarter(starter)` | every contrast pair with ratio, need and pass; repairs |
| `themeOf(session, starter)` | the ten values the slide needs |
| `readWish(text)` | code table first, then the fast model: moves and intent (the one function with a model call) |
| `acceptStarter(session)` | writes `advisor.accepted`, one entry per contract field |
| `advisorValue(session, path)` | the chosen value for a token path, if no token exists |

### Session fields and types

New file `src/lib/advisor/types.ts`; two optional fields on existing types, so a stored session stays valid.
Sessions are saved whole as one JSON text (`chSaveSession`, `src/lib/clickhouse.ts:193-204`), so a new field
needs no migration.

```ts
export const AXES = ["temperature", "letterform", "density", "volume", "corners", "address", "energy"] as const;
export type Axis = (typeof AXES)[number];
export type Setting = Record<Axis, number>; // -1 (first end) … +1 (second end), in steps of 0.5

export type ThinReport = {
  level: "empty" | "thin" | "partial" | "enough";
  signs: { id: "T1" | "T2" | "T3" | "T4" | "T5" | "T6" | "T7" | "T8" | "T9"; thin: boolean; says: string }[];
  found: string[]; missing: string[]; sources: number; text_chars: number;
};
export type Constraint = { field: string; value: string; from: string; status: string; settles?: Partial<Setting> };
export type Direction = { id: string; name: string; line: string; setting: Setting; fonts: { heading: string; body: string }; stands_for: string };
export type StarterValue = { value: string; from: "sources" | "advisor"; rule: string; inputs: string[] };
export type StarterSystem = {
  colors: Record<"primary" | "secondary" | "accent" | "background" | "surface" | "text" | "text_secondary", StarterValue>;
  fonts: { heading: StarterValue; body: StarterValue; stand_in: { heading: string; body: string } };
  shape: { radius_px: number; body_px: number; line_height: number; heading_weight: number };
  voice: { words: string[]; examples: { document: string; text: string; written_by: "template" | "model" }[] };
  start_with: string[]; // plan item ids
  checks: { pair: string; ratio: number; needs: number; passes: boolean }[];
};
export type AdvisorPair = {
  id: string; kind: "direction" | "axis" | "hue" | "voice" | "change"; axis?: Axis; reason: string;
  options: { key: "A" | "B" | "C"; label: string; setting: Setting }[]; shown_left: "A" | "B" | "C";
  answer?: { choice: "A" | "B" | "C" | "both" | "neither"; via: "voice" | "click" | "text"; heard?: string; at: string };
};
export type AdvisorState = {
  state: "offered" | "asking" | "proposed" | "accepted" | "declined";
  thin: ThinReport; // why it was offered, as measured then
  constraints: Constraint[];
  open_axes: Axis[]; belief: number[]; // one weight per possible owner over the open axes
  setting: Setting; pairs: AdvisorPair[];
  proposal?: StarterSystem;
  changes: { at: string; said?: string; moves: { axis: Axis; by: number }[]; taken: boolean }[];
  accepted?: { at: string; by: string; fields: Record<string, { value: string; rule: string; inputs: string[] }> };
  superseded?: { field: string; value: string; by: string; at: string }[];
};
```

| Type | Addition | File |
| --- | --- | --- |
| `Session` | `advisor?: AdvisorState` | `types.ts:239` |
| `Company` | `size?: { band; employees?; founded?; quote; source }` | `types.ts:28` |
| `FieldStatus` | `"chosen"` | `master-brand.ts:25` |
| `BrandTheme` | optional `radius`, `headingWeight`, `spacing` (phase 2) | `proof.tsx:11` |

The proposal is not stored as picks of card 6 (`design_overrides`). Those are per document, are checked against
the list of values the sources show (`applyDesignChoice`, `design-system.ts:804`), and never reach the contract
fields (`design-overrides.ts:8-10`). The advisor needs the opposite on all three counts.

### A mode, not a step

`Step` stays `company | plan | upload | decide | done` (`types.ts:6`). The advisor is a state on the session,
`session.advisor.state`.

- A thin brand reaches "done" quickly, and the offer is made there. The owner may also come back to it days
  later, or say "help me with the brand" from any step.
- A sixth step would sit in every company's progress bar (`STEPS`, `page.tsx:12-18`), also Deutsche Bahn's.
- `hear` gets one line before it looks at the step (`engine.ts:1192-1206`): if the advisor is asking or has a
  proposal up, the sentence goes to `hearAdvisor` first. It returns "not for me" for anything else (a web
  address, "add an invoice"), and the step's own handler takes over.
- The page shows `AdvisorCard` whenever `session.advisor` exists, above the brand file card. It has no number: it
  is an offer, not one of the seven steps. The text field's hint gets a line for it (`placeholderFor`,
  `src/components/guide.tsx:151-157`).

### Routes and the engine

- New route `src/app/api/advisor/route.ts`, built like the others (`src/app/api/agent/route.ts`):
  `POST { sessionId, action: "start" | "decline" | "answer" | "say" | "accept" | "undo" | "restart", pairId?,
  choice?, text? }`, answering with the usual `{ session, say }` (`EngineResult`, `types.ts:267`). The route
  handler guide for this Next.js version is `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md`;
  read it before writing the file.
- `src/lib/advisor/` holds the logic and returns the lines to say. `engine.ts` gets three small edits: the offer
  in `wrapUp`, the line in `hear`, and one exported wrapper `advise(session, input)` that calls the advisor and
  then saves. The advisor must not import `engine.ts`, or the two files import each other.
- **Saving.** `persist` rebuilds the brand file and every design system and syncs them on each call
  (`engine.ts:51-74`). Answers to pairs change none of those, so they use the light save that replies already
  use (`said`, `engine.ts:88-92`). Only "Use this" and "decline" go through `persist`.

### Voice

Nothing new on the client. The guide's lines are spoken as they come back (`run`, `page.tsx:65-102`), and what
the owner says arrives at `/api/agent` (`sayToGuide`, `page.tsx:163-178`) and so at `hear`. Two points:

- A pair must be answerable without seeing letters: "the first one", "the warmer one", "the one with the round
  corners". `quickChoice` covers first and second (`engine.ts:1327-1336`); the fast model gets the two labels,
  as it gets the two options today (`engine.ts:1304-1315`).
- The guide's lines for pairs are short and name the one thing that differs: "Same slide twice. Left sharp
  corners, right round. Which is more you?" That is the focus line the research recommends
  (`02-elicitation.md:32`).
- The guide's sentences are English only (`README.md:330`). German is phase 4, and brings one more voice axis:
  "Sie" or "du".

### Cost and latency

| Moment | Model call | Time |
| --- | --- | --- |
| Thin check, the offer | none | one stored measurement read per file |
| Three directions, any pair | none | drawn in the browser |
| A click on a pair | none | one request with the light save |
| "A", "the first one", "both" | none: code | the same |
| Any other spoken answer | fast model, a pick from a list | 0.4 s for a one-word pick in the stored telli run (`local-examples/telli/output/model-calls.json`); the README says about 1 s (`README.md:100`) |
| "warmer" | none: the word table | the same as a click |
| "less corporate" | fast model, up to two moves from a list, under 60 tokens | about 1 s |
| The starter system and its checks | none | arithmetic |
| The offer drawn as a document | none | one build of the design systems on a session copy; not timed yet |
| Example lines in the company's words (phase 3, optional) | reason model, about 80 tokens | 2 to 3 s at 37 tokens per second (`extraction-v2.md:78-79`); this model's calls took 1.9 to 6.0 s in the stored runs |
| "Use this" | none | one full `persist` |

A whole session of 8 pairs and 2 changes is about 10 turns. By click it needs no model. By voice it needs at
most ten calls of the fast model, about 10 s in total. No Tavily search and no Firecrawl credit is spent. Prompts
are a few hundred tokens, far under the 8,192-token window (`spark.ts:288`). With Gemini as provider the same
calls go through `sparkChat`, which maps the roles (`spark.ts:96-102`).

## 5. Evaluation: how to tell that it helps

| # | Check | How | Passes when |
| --- | --- | --- | --- |
| E1 | **The detector says the right thing** | 11 constructed sessions in `tests/advisor/thin.test.ts`, with the expected level written before the code: nothing at all; one front page in a system font; one front page with logo, colour and web font; one invoice in Arial; a template site in a framework's stock colours; a logo PDF only; one site that could not be read; a good site plus a brand kit; and the three stored example runs | 11 of 11. The three real ones must not be thin |
| E2 | **The guide does not talk down** | tests over the sentences: "small" appears only with a quote and its source; the word "you have" never precedes "no" or "little"; what was found comes first | all hold |
| E3 | **Every starter system is legible** | `tests/advisor/starter.test.ts` builds a system for every setting on a grid (3 values on each of the 5 visual axes, 7 hues, with and without a fixed colour, including a yellow and a pale grey as the fixed one): about 5,000 systems | every pair in `checks` passes (4.5:1 body text, 3:1 large text and lines, WCAG 2.2); a fixed value comes out byte for byte; lead and accent are 10 ΔE00 apart or the accent is absent; body size is at least 10 pt on paper formats |
| E4 | **The preference model behaves** | `tests/advisor/preference.test.ts`: invented owners with a hidden setting and one wrong answer in five, fixed random seed | never asks a fixed axis; never repeats an axis before every open one was asked; stops at 8; no pair with a failing side; results within 3 points of tonight's run (82 % of axes right, 64 % of owners with at most one wrong; 89 % and 84 % with two axes fixed) |
| E5 | **It converges with people** | five invented small companies on cards ("a bakery that wants to feel hand-made", "a two-person tax office", …), played by five people who did not build it. Count questions to the proposal, changes by talking, time, and "would you send an offer that looks like this?" from 1 to 5 | median at most 8 questions and 2 changes, under 4 minutes, median answer 4. Five people is a smoke test, not a study |
| E6 | **Pairs earn their place** | the same five, shown direction "Clear" without any question, same rating | the proposal after pairs is rated higher by at least 4 of 5. If not, the three directions are enough and phase 2's pairs come out |
| E7 | **Nothing chosen is called measured** | `tests/advisor/brand-file.test.ts`: every contract field whose value came from the advisor has status `chosen` and an entry in `onboarding.advisor.fields`; no advisor value has another status; with a proposal up and not taken, the contract fields equal those without an advisor; a token for the same path wins | all hold |
| E8 | **Other brands are untouched** | the existing tests and `npm run score` on the three example sets | 96 tests still pass; the scores do not move; none of the three gets an advisor block |
| E9 | **The owner agrees with themselves** | one pair is shown twice, sides swapped; logged | reported, not a gate. A repeat in the same sitting is not independent (`02-elicitation.md:55`); it is a first measure of the 0.2 |

## 6. Phases

Each step leaves the app working and can be the last one.

### Phase 1: say it, and three directions (one night)

**1a. Detection and the sentence (about 2 h; no model, no page change beyond one button).**

| File | Change |
| --- | --- |
| new `src/lib/advisor/types.ts` | `ThinReport`, `AdvisorState` with the fields 1a needs |
| new `src/lib/advisor/thin.ts` | `thinBrand`, `companySize` (text search only), the guide's sentences |
| `src/lib/types.ts` | `Session.advisor?`, `Company.size?` |
| `src/lib/engine.ts` | in `wrapUp` (`:1152`): compute the report, store `advisor = { state: "offered", thin }`, add the offer |
| `src/lib/master-brand.ts` | `onboarding.advisor.why_offered` next to `nothing_measured` (`:363`) |
| `src/components/cards.tsx` | in the empty-file warning (`:627-634`): a second sentence with what was found |
| new `tests/advisor/thin.test.ts` | E1, E2 |

Done when: a session with one front page and nothing else ends with the offer sentence, lists what was found and
what was not, and the three example runs sound as before.

**1b. Three directions as A, B, C (about 3 h; no model).**

| File | Change |
| --- | --- |
| new `data/advisor-directions.json` | six directions, the order per sector group, one reason line each |
| new `src/lib/advisor/palette.ts` | OKLCH to hex; paper, ink, second text, surface, accent; contrast repair |
| new `src/lib/advisor/directions.ts` | `constraintsOf` (tokens only; the logo's colour comes in phase 2), `directionsFor`, `themeOf` |
| new `src/components/advisor.tsx` | `AdvisorCard`: the report in words, three tiles with `Slide`, "Not now" |
| `src/components/proof.tsx` | optional `copy` on `Slide`; default is today's text |
| new `src/app/api/advisor/route.ts` | `start`, `decline`, `answer` |
| `src/lib/engine.ts` | exported `advise`; the line in `hear`, with A, B, C understood by code |
| `src/app/page.tsx` | the card and one action |
| `src/app/globals.css` | three tiles in a row (`.opts` is two columns, `:272`) |
| `src/lib/master-brand.ts` | `onboarding.advisor.answers` and `kept_from_sources`; contract fields untouched |
| new `tests/advisor/palette.test.ts`, `directions.test.ts` | E3 for the three directions; a fixed colour survives |

Done when: the thin session shows three slides around its own logo and colour, a click or "B" records the pick,
the brand file lists it under `onboarding.advisor`, and its contract fields are the same as before the click.
What 1b does not do yet: the pick changes no document. The card says "recorded; in the next version this becomes
your starting point".

### Phase 2: pairs, a profile, a starter system (about 2 days)

| Step | Files |
| --- | --- |
| 2a. Pairs and the preference model | new `src/lib/advisor/preference.ts`; `advisor.tsx` (pairs, both, neither, why it asks); the voice sentence table in `data/advisor-voice.json`; the hue row; E4 |
| 2b. The starter system and its previews | new `src/lib/advisor/starter.ts`; the logo's colour (`constraintsOf` with `flatColorsOfPicture`); `proof.tsx` (`radius`, `headingWeight`, `spacing`); the offer drawn through a session copy; font files and `@font-face` in `globals.css`; E3 in full |
| 2c. "Use this" | `acceptStarter`, `advisorValue`; the fallback at `master-brand.ts:45`, `design-system.ts:175`, `proof.tsx:40`; `FieldStatus` `chosen`; `brand-sheet.tsx:50` and `design-gallery.tsx:27`; `superseded`; E7, E8. **Needs the platform's tag for `chosen` first** |

Done when: an owner with one web page gets from the offer to a brand file with seven colour fields, two
typefaces and three voice words in under ten answers, every one of them marked `chosen` or `measured`, and the
sample slide and the design systems appear for a session that had no token.

### Phase 3: talking (about 2 days)

`readWish` with the word table and the fast model; before and after as a pair; undo and restart; `hearAdvisor`
in full; size by checked quote, with two words added to the Tavily query; optional example lines by the reason
model, marked; E5, E6 and E9 run with people.

### Phase 4: the other apps (1 to 2 days, with their owners)

`chosen` in `platform/src/lib/types.ts` and its tag table; in the v2 file and its schema; a note in the
generator's design file that these values are the owner's starting choices; a question when a later measurement
meets a chosen value; the gap mode for level "partial" (the advisor proposes only the missing roles, around
everything measured); German with "Sie" or "du"; the sector order from our own count of picks.

## Risks

| Risk | What limits it |
| --- | --- |
| **Every small company gets the same look.** Three directions, Inter, a blue | The owner's own colour and logo lead. A company without a colour picks its hue itself. Only one direction is the common one. The card calls the result a starting point |
| **The licence of the dataset** | No content is used. The values come from public rules. What remains is the open question about counts; see below |
| **A proposal close to a known brand in the same trade** | Not checkable by us. The card says that nobody checked the proposal against other companies' marks |
| **"Small" said to a company that is not, or that minds** | The gate is evidence. Size is said only with its quote. A company known to be large gets the "I could not read" wording |
| **A big brand looks thin because its site blocked the browser.** Zalando's portal refused 7 of 9 pages in one run (`extraction-v2.md:220`) | The guide already knows when a site was asked for and nothing came (`siteUnread`, `engine.ts:157`). Then the offer is a link and the first sentence is about the page |
| **Wrong axes after noisy answers:** about one in five | The stop rule assumes it. The full proposal and one sentence fix it |
| **The model misreads a wish** | It can only pick from seven axes; the guide says what it changed; "back" undoes it |
| **A free typeface the owner cannot use in Word** | The starter system names an installed stand-in per face, and says which one is drawn when (`proof.tsx:60-64` does this today) |
| **A chosen value read as fact later** | The status, the block in the file, the label on the page; and the platform change before 2c |
| **Slow clicks** | Pair answers skip `persist` |
| **Collisions tonight.** `engine.ts`, `types.ts`, `cards.tsx`, `page.tsx`, `globals.css` are being edited | Almost all new code is in new files. Each shared file gets one to three small edits, listed above |

## What I would not do

- **Take looks from the most copied DESIGN.md files.** They are other companies' identities, and the licence
  forbids it twice.
- **Let a model write the palette or name the typefaces.** It cannot check contrast, and "a warm terracotta" is
  not a value.
- **Ask for adjectives.** "How would you describe your brand?" is the question small owners cannot answer and
  the plan already rules out (`BUILD_PLAN.md:312`).
- **Put a proposal into the contract fields before the owner takes it,** or mark it `confirmed` after.
- **Ask more pairs to be sure.** Twice as many questions buy 9 points.
- **Change a measured value because an answer points the other way.** If the owner wants to replace their own
  colour, that is a decision about their material and belongs in card 4 or card 6, not in the advisor.
- **Run the loop in the generation engine,** which would tie a thin company's first five minutes to a second
  server and a cloud model.
- **Offer a dark page for letters and invoices.**

## Design choices

| Question | Taken | Instead of | Why |
| --- | --- | --- | --- |
| Where do advisor values live? | `session.advisor`, read through one fallback | tokens with a new status | `reanalyze` rebuilds the tokens from measurements (`engine.ts:842-853`); a proposal would be lost or would have to be threaded through `analyze.ts` |
| Step or mode? | mode | a sixth step | no new step for the companies that never see it; reachable from "done" and later |
| Pairs as `Question`s? | own type, same look | `session.questions` | questions are rebuilt, are about one measured token, and feed the "avoid" list |
| Who chooses the next pair? | code, from the belief | the model | it can be tested and it can say why it asks; in the one study that compared them, a coded selector and a model's own questions came out within 3 % of each other (`02-elicitation.md:51`) |
| The belief | weights over all possible owners | one number per axis | the three-direction pick ties axes together; 128 numbers are exact and need no approximation |
| One thing per pair? | yes, after the three directions | pairs that differ in several things | the guide can name the difference, and voice needs that |
| Voice sentences | written by hand, filled by code | a model per company | no invention, no wait; the model version is optional and marked |
| Per-sector lists | by hand now, from our own picks later | from the dataset | the dataset has no sector signal |

## What was checked for this plan, and what was not

Checked on 28 Nov 2026:

- Every file named above was read on this branch; line numbers were taken at the end of the evening.
- The DesignSpecs counts in the two tables were computed tonight from the three JSONL files (popularity by stars
  and by copies, the share of brand-named files, the axis shares, typefaces, style words, 17,233 contents with a
  readable header). Counting unit: unique content. The earlier studies weight by repository group or lineage, so
  their figures differ by a few points; where both exist, theirs are the more careful ones.
- The preference model was simulated (4,000 invented owners per setting, exact update, answer noise 0.15 to
  0.3). At noise 0.3 only 73 % of the axes are right after 8 questions; at 0.15, 87 %.
- The thin signs were worked through by hand on the three stored example outputs.
- The stored model timings were read from `local-examples/telli/output/model-calls.json` and
  `local-examples/deutsche-bahn/output/model-calls.json`.

Not checked:

- **No live run.** The shared server at `localhost:3111` answered `/api/health`, with the Spark reachable and its
  four models present, but `POST /api/session` returned HTTP 500 with an empty body: the session store
  (ClickHouse at `localhost:8123`) was not reachable. No company lookup was made and no credit was spent.
- The threshold on a real small company. The answer noise for pictures. Whether people who are not designers
  can tell the two sides of a `density` pair apart at slide size.
- The licences of the ten typefaces. Their glyph coverage.
- How long a design system build on a session copy takes.
- Whether `flatColorsOfPicture` gives the mark's colour from a small logo crop: it was written for swatches and
  leaves out the colour of text (`measure.ts:418-422`), and a wordmark is text-like. If it does not, the logo
  step needs its own pixel count.
- Nothing was rendered: no direction has been seen on the slide.

## Notes for the README (a later step writes it)

- "Brands with little material": the nine signs, the threshold, and that the gate is what was found, not company
  size.
- The status table gains `chosen`, with the sentence that separates it from `confirmed` and `derived`.
- `onboarding.advisor` in the list of what the extension carries.
- "What leaves the laptop" stays as it is: the advisor sends nothing new out. If fonts are loaded from a font
  service instead of from the repo, that line changes.
- "Known limits": directions are six hand-written starting points; nobody checked a proposal against other
  companies' marks; English only.
- Under "Files": `src/lib/advisor/*`, `data/advisor-directions.json`, `src/app/api/advisor`.
- The DESIGN.md dataset is used for the choice of axes and the order of directions only; no content of it is in
  the repo.

## Open questions for the owner

1. **The dataset's licence.** It is for academic use. This plan uses counts from it to choose axes and an order,
   and no content. Is that acceptable for the product, or should the order be set by hand and the dataset be
   named only as the reason we looked? The earlier study asked the same (`05-designspecs-utility.md:297`).
2. **Fonts in the repo or from a service?** In the repo: about ten families as files, licence texts next to
   them, nothing leaves the laptop. From a font service: no files, but every preview calls a third party.
3. **May a chosen value sit in the contract fields at all,** or only under `onboarding.advisor` until someone
   confirms it a second time in the platform? The plan says yes after "Use this", because otherwise the
   generator fills the field with its own blue.
4. **Who writes the six directions and the voice lines?** They are the product's taste. They should be written
   by someone who would defend them, and reviewed by one person who is not a developer.
5. **Should the advisor also be offered to a company that has a brand** but misses the voice or the story (level
   "partial", Deutsche Bahn's documents-only run)? Phase 4 plans a gap mode. It could come earlier.
6. **How should size be asked when the web says nothing?** Options: not at all (the plan), one extra search
   (one Tavily credit), or one spoken question ("How many are you?").
7. **Instagram.** When the Apify source exists, a small company's account may be its only material. Its
   pictures would give colours (T5) and its captions a voice (T8). The thin check should count it as a source;
   whether an account's look is the brand or the feed's fashion is a question of its own.
