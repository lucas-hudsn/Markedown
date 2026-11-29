# Plan: one company is not one voice and one look (brand units, contexts, variants)

Branch `onboarding-v3`, written 28 Nov 2026. **A plan only: no product code was changed for it.**

It answers this part of the owner's notes: "Big firms might have different branches like DB with DB Marketingportal
and DB Freight, different tone for customers than to investors, different ads as well ... also international
companies."

Every code reference below was opened and checked on this branch. Where two designs were possible, the one taken
and the reason are in "Design choices". Paths are relative to `onboarding/` unless they start with `platform/`,
`presentation/` or an absolute path. Other agents are editing `engine.ts`, `types.ts`, `cards.tsx`, `page.tsx`,
`master-brand.ts` and `profile.ts` tonight, so find a function by its name if a line number is off by a few lines.

## Summary (two minutes)

**The problem.** Today every source goes into one pool and every disagreement becomes "which one is right, A or B?".
The loser is banned. The only other answer, "both", drops the check altogether.

**What the two example sets show.** Read file by file, most disagreements are not between branches. They are between
*how a document is made* (a designed PDF, an office file, a ticket printed by a system) and between *old and new*.
Deutsche Bahn's 2026 decks are set in DB Neo Office with black text, its designed documents in DB Neo Sans with
`#231F20`, and both are right. DB Cargo and the passenger business share typeface and red; they differ in their
documents, their legal entity, their claim and one colour.

**The idea.**

1. A company is a small tree: the master brand, and under it units (DB Cargo). Across the tree run three contexts:
   audience, channel, language. A context or a unit holds only what differs from the master. Everything else is
   inherited.
2. Code tags every source with what it can read about it: unit, audience, channel, language, date. No model, no form.
3. The tags are used to say *why* two sources disagree: here against there, old against new, or a real conflict.
4. Where the sides belong to different contexts, the owner gets a third answer next to A and B:
   **"Both, on purpose: A here, B there."** It stores a scoped value instead of a banned one.
5. `master_brand.json` stays the master, field for field. Variants sit beside it under one new key, and
   `resolve(brand, { unit, audience, channel, locale })` gives an agent the values for one request.

**Three phases.**

| Phase | What ships | Size |
| --- | --- | --- |
| **1. Tag, explain, one new answer** | Tags on every source. Questions that name contexts and dates. The answer "both, on purpose". `variants` in `master_brand.json`, `resolve()`, a resolved download. Code only, no model call, no new dependency | one night, in three steps that each ship alone |
| **2. Units, and what pooling hides** | Units proposed and confirmed with one click. An analysis per context that finds values the pool buries (DB Neo Office). Rules, voice and the document plan with a scope. Design systems built with the values of their channel | 2 to 3 days |
| **3. Outputs for the other apps, countries** | Units as brands of their own in ClickHouse, design-system files per unit, the v2 modes, platform and generator, language and country, recency in the scoring | 2 to 3 days, with the owners of `platform` and `presentation` |

**What ships first:** step 1a (tags, read-only labels, about 1.5 h), then 1b (questions say why, about 1 h). Stop
there if the night is short; it already changes what the owner reads. 1c adds the answer and the output.

**A small company** gets no new card and no list, and its file has no `variants` key unless it uses the new
answer. The gate is evidence, not company size.

## What happens today

| What | Today | Where |
| --- | --- | --- |
| A source | A file id, a name, a kind, a page label; a web page also has its address. Nothing says which part of the company it is from, who it is for, or when it was made | `src/lib/types.ts:69-106` |
| Evidence | Each row carries the source's label and authority, nothing else about its context | `types.ts:108-130`, `src/lib/analyze.ts:73-87` |
| Pooling | One cluster set per role over all files. A guide weighs 0.9, a website 0.5, any other document 0.4. Recency is not scored | `analyze.ts:10`, `analyze.ts:40-41`, `analyze.ts:319` |
| A disagreement | A question whenever one of four share rules fires. "No source uses both values" is itself a reason to ask. Who the sources belong to is never looked at | `analyze.ts:276-317`, `analyze.ts:314-315` |
| Independent sources | Pages of one host are one source. The host is used for nothing else | `analyze.ts:272-274`, `analyze.ts:657-664` |
| A token's context | Only `screen-light` or `screen-dark` | `types.ts:152`, `analyze.ts:385` |
| A question | Exactly two options; answered A, B, both or neither | `types.ts:179`, `types.ts:184` |
| A or B | A rule "Use A; avoid B" for all documents and all media, with B as a banned value; B goes on the avoid list | `src/lib/engine.ts:989-1010`, `src/lib/master-brand.ts:309-314` |
| "Both" | The token becomes `flexible`: "I'll keep that one flexible and won't check it" | `engine.ts:1021-1024`, `src/components/cards.tsx:549-559` |
| A rule's scope | `doc_types` and `medium` exist and are always `["*"]` | `types.ts:195`, `engine.ts:501`, `engine.ts:996`, `src/lib/guide-rules.ts:867` |
| Voice | One `session.voice` for the company | `types.ts:242`, `engine.ts:470-476` |
| The company | One name, one sector, one document plan | `types.ts:28-48`, `engine.ts:106-108`, `src/lib/taxonomy.ts:25`, `taxonomy.ts:98` |
| Language, date | Not recorded for a source. `default_locale` is the fixed string `"en-GB"` | `src/lib/measure.ts:65-81`, `src/lib/profile.ts:24` |
| A colour from one small source | A stray only if its family is under 5 % of the pool and comes from one file; above that it becomes a brand colour | `analyze.ts:443` |
| Finding sources | Only the company's own registrable domain is searched | `src/lib/discover.ts:111-116`, `src/lib/tavily.ts:69` |
| Outputs | One `master_brand.json` per `brand_id`, one design system per planned document, all from the one token set, looked up by path | `master-brand.ts:44`, `master-brand.ts:318`, `src/lib/design-system.ts:143-144`, `design-system.ts:426-454` |

The app's README names the gap: "An A/B question cannot express 'this typeface for the main headline, that one for
the rest'; 'both' keeps both without a rule" (`README.md:328`). BUILD_PLAN planned for a tree without building it: a
`Brand` has `parent_id` and `inheritance_mode` (`/Users/sebastian/Projekte/261128_Hackathon/BUILD_PLAN.md:211`), the
sub-brand toggle is a stretch item (`BUILD_PLAN.md:665`), and §4 chose "one token set, scoped rules ... never a
forked token" (`BUILD_PLAN.md:225`). This plan keeps that choice as the default and opens one door in it: a value
the owner explicitly confirmed for a context, or that a guide for that context states.

## What the example sets really show

From the stored runs (`local-examples/*/output/brand-file.json`, which are older than part of the current code,
`docs/plans/extraction-v2.md:267`) and from the PDFs in `local-examples/*/documents/`, opened read-only with the
app's own MuPDF build for this plan.

### Deutsche Bahn: 11 files in the run, 3 extras

| File | Names in its text | Made with (file metadata) | Made | Typeface | Text colour |
| --- | --- | --- | --- | --- | --- |
| 3 DB Cargo files: price list, service catalogue, terms | DB Cargo AG | InDesign | 2025-11 to 2026-01 | DB Neo Sans | `#231F20` |
| `db-fahrgastrechte-formular-2025-02-de.pdf` | DB Fernverkehr AG, DB Dialog GmbH | InDesign | 2025-11 | DB Neo Sans | `#231F20` |
| `db-fahrgastrechte-one-pager-de.pdf` | DB Dialog, DB Fernverkehr, DB Regio | InDesign | 2024-10 | DB Sans | `#231F20` |
| `db-passenger-rights-form-en.pdf` | DB Dialog GmbH | not stated | 2019-05 | DB Sans | `#000000` |
| `db-daten-und-fakten-2023-de.pdf` | no legal entity on the first pages | InDesign | 2024-03 | DB Sans Cond | `#1D1D1B` |
| 2 BahnCard invoices | DB Fernverkehr AG, DB Vertrieb GmbH | Word template, written by a server library | 2015-10, 2023-04 | DB Office, Droid Sans | `#000000` |
| ticket 2015, voucher 2018 | ticket: DB Fernverkehr AG, DB Regio AG; voucher: none | XSL formatter, Apache FOP | 2015-11, 2018-12 | Arial, Helvetica | `#000000` |
| extra: ticket 2026 | none | a system (producer entry only) | 2026-09 | Helvetica | `#000000` |
| extra: DB Cargo company deck | no legal entity on the first pages | PowerPoint | 2026-11 | DB Neo Office | `#000000` |
| extra: investor update deck | Deutsche Bahn AG | PowerPoint | 2026-10 | DB Neo Office | `#000000` |

What this says about the questions the run asked (`local-examples/deutsche-bahn/README.md:34-42`):

- **Heading and body typeface, DB Sans or DB Neo Sans.** Every DB Neo Sans source is from November 2025 or later,
  every DB Sans source from 2024 or earlier, and DB Neo Sans is on the freight side *and* in the 2025 passenger
  form. This is old against new, not branch against branch. A detector that looked only at the branch would report
  "DB Cargo uses DB Neo Sans". Today the default answer A picks the old one (same README, line 93), because the
  pool has no date.
- **Text colour, `#231F20` or `#000000`.** The designed pieces use the first. The Word-template invoices, the
  system-printed ticket and voucher, and both 2026 decks use the second. A 2026 ticket is still Helvetica in pure
  black, eleven years after the 2015 one. That is three ways of making a document, not drift. Answering "which one
  is right?" today bans `#000000` for a company whose tickets are printed in it.
- **What pooling hides.** Both 2026 decks are set in DB Neo Office. In one pool that is a minority candidate, so
  the presentation design system is built in DB Neo Sans and would report the company's own decks as drift
  (`design-system.ts:304-311`). DB's portal, held back as the answer key, says office work uses DB Neo Office
  (`/Users/sebastian/Projekte/261128_Hackathon/research/demo-candidates/deutsche-bahn/ground-truth/db-mp-de-typografie-buero.md`).
- **Where the freight unit does differ.** Its documents, its legal entity, its claim, and one colour: the stored
  run's `color.secondary` is `#5D6E2B`, and all of its evidence is one file, `db-cargo-agb-2026-en.pdf`. One
  unit's terms set a colour of the whole group.
- **One sector for the whole company.** DB was filed under "Rail freight service", so the plan has a freight quote
  and a waybill, and the ticket, the forms, the voucher and the terms were labelled "something else"
  (`local-examples/deutsche-bahn/README.md:42`, `output/design-systems/`).
- **Legal entities are not units.** Passenger documents name DB Fernverkehr AG, DB Vertrieb GmbH, DB Dialog GmbH
  and DB Regio AG, often two or three on one page. A marketing lead does not think of those as four brands. DB
  itself runs one umbrella brand and names DB InfraGO as the one unit with an identity of its own
  (`.../deutsche-bahn/ground-truth/db-mp-de-markenstrategie.md`).

### Zalando: 15 sources in the run, 6 extras

| Sources | For whom | Made | Typeface | Orange |
| --- | --- | --- | --- | --- |
| 9 pages of `brand.zalando.com` | the brand itself | live | Zalando Sans | `#FF4C00` |
| 2 pages of `corporate.zalando.com` | press, investors, candidates | live | ZalandoSans-Regular, -RegularExtended | none; text `#1A1A1A` |
| `zalando-q3-2026-fact-sheet.pdf` (Workiva) | investors | 2026-11 | Zalando Sans | `#FC6921` |
| `zalando-financial-deep-dive-2026-deck.pdf` (Google Slides) | investors | no date in the file | Zalando Sans, Zalando Sans Semi Expanded | `#E78860` |
| `zalando-coupa-supplier-portal-guide-de.pdf` (Google, German) | suppliers | no date in the file | Arial | `#FF6900` |
| `zalando-partner-program-webinar-qa.pdf` (Illustrator) | partners | 2020-04 | Arial | `#FF6900` |

- **Primary colour, `#FF4C00` or `#FF6900`** (`local-examples/zalando/README.md:37`). In the stored evidence the
  `#FF6900` side is the supplier guide (74 % of that side), the partner Q&A (20 %) **and the 2026 investor fact
  sheet** (5 %, its `#FC6921` is folded in as a near value). So neither "partners only" nor "old only" holds
  cleanly. Code must not suggest "on purpose, for partners" here. It can say who uses B and from when.
- **Heading typeface.** Zalando Sans Semi Expanded (one deck) against ZalandoSans-RegularExtended (the corporate
  site): one family spelled two ways (same README, line 38). One source on each side. Not a variant.
- **Investors.** The two 2026 investor documents agree with the brand on the typeface and each use an orange of
  their own. Two sources, two values: not an investor colour.
- **Rules.** 88 sentences from the portal are proposed as rules for all documents and all media
  (`guide-rules.ts:867`). A writing rule for shoppers would be checked on an investor fact sheet. Zalando's portal
  has a corporate brand "for investors, partners, media and talent" beside the consumer brand
  (`.../zalando/ground-truth/zalando-brand-toolkit-corporate-brand.md`).

The research files named above are held-back answer keys. They inform the model and the checks, never the
onboarding input.

### What follows

1. The axis that carries real, stable differences in colour and type is **channel**: how a piece is made and where
   it is seen.
2. **Age** explains most of the rest and has to be told apart from context before anything is forked.
3. **Units** differ in document sets, entity, claim, lock-up and sometimes a colour. They need a tree, but not on
   the first night.
4. **Audience** shows in voice, language and which documents exist, more than in tokens.
5. A variant needs two independent sources that agree, or a guide that states it. One document is an accident.
6. A file's date is its export date (the form named "2025-02" was exported in November 2025), and 3 of the 24 PDFs
   carry none. Dates are good enough for old against new, and missing dates must count as "unknown", not as "new".

## What stays as it is

- **Code measures, models pick from lists** (`docs/plans/extraction-v2.md:67-69`). No model names a unit, decides
  that a difference is on purpose, or gives a value.
- **Only a human answer confirms** (`engine.ts:1-4`). A measured difference between contexts is a candidate.
- **`session.tokens` and `session.rules` keep their meaning: the master.** About a dozen places look a token up by
  path alone (`master-brand.ts:44`, `design-system.ts:144`, `src/lib/master-brand-v2.ts:267`). The generator turns
  every confirmed rule of a brand file into a presentation rule and every `banned` value into an avoided one
  (`presentation/src/context/brand_store.py:195-203`). Scoped data therefore goes into new arrays.
- **The team contract keeps its shape.** The fields of `master_brand.json` are the master brand, value for value.
- **A tag by itself changes no value.** It changes what a question says and which answers are offered.

## 1. The model

**The tree.** The master brand is what exists today. A **unit** (DB Cargo) is a child with its own name and
material. It inherits everything and overrides only what differs. A unit with an identity of its own (DB InfraGO)
is marked `inherits: "none"`: nothing of the look falls back to the parent. A subsidiary with another name and
another identity is not a unit; it is a brand with its own onboarding.

**Three contexts beside the tree.** They are not brands and combine with any unit.

| Axis | Values | Notes |
| --- | --- | --- |
| `audience` | `customers`, `investors`, `partners`, `candidates`, `press`, `employees` | the owner's five, plus staff. A fixed list in phase 1 |
| `channel` | `document`, `advert`, `social`, `web`; and two kinds of document: `office` (Word, PowerPoint, Google Docs) and `system` (printed by a system: tickets, statements) | the owner's four, plus the two the DB files call for. `office` and `system` fall back to `document` |
| `locale` | a language (`de`), later language and country (`de-AT`) | `de-AT` falls back to `de` |

**A scope** is a point on those four axes: `{ unit?, audience?, channel?, locale? }`. A missing key means "any";
`{}` is the master. The field is called `scope`, never `context`: `Token.context` already means light or dark page
(`types.ts:152`) and the v2 file has `modes.*.contexts` (`master-brand-v2.ts:921`).

**Age is a property, not a context.** A source gets a date. It is used to tell old against new, and for nothing
else until phase 3.

### Types

New file `src/lib/scope.ts`, pure, without Node imports, so the page can use it too:

```ts
export const AUDIENCES = ["customers", "investors", "partners", "candidates", "press", "employees"] as const;
export const CHANNELS = ["document", "office", "system", "advert", "social", "web"] as const;
export type Audience = (typeof AUDIENCES)[number];
export type Channel = (typeof CHANNELS)[number];
export type Scope = { unit?: string; audience?: Audience; channel?: Channel; locale?: string };
export type ScopeAxis = keyof Scope;
export type ScopeReason = {
  by: "host" | "path" | "text" | "file-name" | "metadata" | "file-kind" | "language" | "label" | "account" | "owner" | "model";
  note: string; // "names DB Cargo AG on page 1", "made with Adobe InDesign"
};
export type BrandUnit = {
  id: string; name: string; parent: string | null; inherits: "all" | "none";
  hosts: string[]; entities: string[]; handles: string[];
  status: "proposed" | "confirmed" | "dismissed"; signals: string[];
};
export type Variant = {
  id: string; scope: Scope;
  kind: "token" | "voice" | "logo" | "documents"; // phase 1: token only
  path: string;      // token path when it was made, e.g. "color.text"
  field: string;     // contract path, e.g. "visuals.colors.text_primary"
  value: string;
  replaces: string;  // the master value it stands in for: the anchor after a re-analysis
  status: "observed" | "confirmed" | "declared";
  sources: string[]; question_id?: string; confirmed_by?: string; confirmed_at?: string;
};
```

Changes to existing types, all optional fields, so a stored session stays valid:

| Type | Addition | File |
| --- | --- | --- |
| `Measurement` | `meta?: { creator?; producer?; created? }` from the PDF's info dictionary or an office file's properties | `measure.ts:65-81`, `src/lib/office.ts` |
| `SourceFile` | `scope?: Scope`, `scope_why?: Partial<Record<ScopeAxis, ScopeReason>>`, `source_date?: string` ("2026-01"), `made_with?: string` | `types.ts:69` |
| `Evidence` | `scope?: Scope`, `source_date?: string` (BUILD_PLAN's name, `BUILD_PLAN.md:219`), copied from the source after each analysis in `reanalyze`. `analyze.ts` is not touched | `types.ts:108`, `engine.ts:757` |
| `Question` | `context?: { verdict: "context" \| "age" \| "either"; axis?: ScopeAxis; says: string; override?: "A" \| "B"; scopes?: Scope[]; exceptions: string[] }`; `answer.choice` gains `"each"`, `answer.scopes?: Scope[]` | `types.ts:172-189` |
| `Rule.scope` | optional lists `unit`, `audience`, `channel`, `locale` beside `doc_types` and `medium` | `types.ts:195` |
| `PlanItem` | `scope?: Scope`, who the document is for (phase 2) | `types.ts:50` |
| `Session` | `units?: BrandUnit[]`, `one_brand?: boolean`, `variants?: Variant[]`, `scoped_rules?: Rule[]` | `types.ts:225` |

There is no stored "overlay" object. An overlay is a view: every variant and scoped rule with the same scope.

### What each axis may override, and what it takes

| | Unit | Audience | Channel | Locale |
| --- | --- | --- | --- | --- |
| Colours, typefaces | yes | only after the owner's answer, or stated by a guide for that audience | yes (office font against print font, web font against both) | stated only (another script needs another typeface) |
| Logo lock-up | yes | no | no; light or dark is already chosen by background (`src/lib/logo-choice.ts:74-99`) | stated only |
| Voice: tone, form of address, audience line, keywords | yes | yes | yes | yes |
| Rules | yes | yes | yes | yes |
| Document set | yes | yes | not applicable: a document type has a channel | yes |

### Invariants (each gets a test)

1. With no variant and no unit, the contract fields of `master_brand.json` and every design system are what they
   are today, and the file has no `variants` key.
2. `resolve(brand, {})` returns the contract unchanged.
3. A variant never equals what it replaces (under 2 ΔE00 for colours, the merge limit of `analyze.ts:21`;
   `sameName` for typefaces, `analyze.ts:60`). After a re-analysis such a variant is removed.
4. A value that was only observed in a context is never returned by `resolve`. It is listed.
5. A unit with `inherits: "none"` never receives its parent's colours, typefaces or logo. A missing value is `null`.
6. Scoped data never appears in `session.tokens`, `session.rules`, the root `field_status` or `palette`.
7. A tag set by the owner is never overwritten by code.

## 2. Detection during onboarding

### Tagging a source

Code only, in `register` when the source is stored (`engine.ts:303`), by one pure function `tagSource()` in
`scope.ts`. Vocabulary lives in a new `data/context-hints.json`, English and German.

| Signal | Gives | Example from the sets | Exists today? |
| --- | --- | --- | --- |
| Host: another registrable domain that carries the company's name, or a sub-domain that names a function | unit, or audience | `dbcargo.com` is a unit candidate. `ir.` investors; `press.`, `newsroom.` press; `karriere.`, `careers.`, `jobs.` candidates; `partner.`, `supplier.`, `eprocurement.` partners. `brand.`, `marketingportal.`, `design.` are the guide: master, no unit | `registrableDomain` (`discover.ts:71-75`); a sub-domain list for finding sources (`discover.ts:25`) |
| Path segment | audience, locale | `/investor-relations`, `/presse`, `/karriere`; `/en`, `/de-de` | the language pattern exists (`src/lib/guide-reading.ts:42`) |
| Legal-entity strings on the first pages (company word plus AG, GmbH, SE, Ltd, Inc, B.V.) | unit candidate | "DB Cargo AG" in all three freight files | text per page is stored (`measure.ts:72`) |
| File name | unit candidate | `db-cargo-preisliste-…` | new |
| The file's own metadata | channel kind, date | "Adobe InDesign"; "Microsoft Office Word"; "AH XSL Formatter", "Apache FOP"; a ticket with only a producer entry. Read with `getMetaData("info:Creator")`, `"info:Producer"`, `"info:CreationDate"`, which worked on all 24 PDFs | new `Measurement.meta`. `office.ts` opens `docProps/app.xml` already (`office.ts:640`) |
| File kind | channel | a web page is `web`; a `.pptx` or `.docx` is `office` | `SourceFile.kind` (`types.ts:72`) |
| Language, by counting common words in the stored text; later `<html lang>` | locale | German and English forms in the DB set | new, about 20 lines; `webpage.ts` records no `lang` today |
| Cue words in the title and first page, at least two different ones | audience | "EBIT", "GMV", "Investor" for investors; "Lieferant", "Supplier", "Partner Program" for partners | new list |
| The page label | audience, as a prior | "invoice" or "ticket" means customers | labels exist (`types.ts:61`) |
| The Instagram account, once the Apify scrape lands | channel `social`, unit by handle | `@dbcargo` against `@deutschebahn` | another agent's work; this plan needs only the handle on the source |
| What the owner says or clicks | any | "the last three are DB Cargo" | phase 2 |
| A model, last | audience only | one more keyed field in the label call that already runs per source (`engine.ts:720-740`) | phase 2, after its accuracy is measured on the hand-tagged sources |

Rules for the tags:

- **A unit is proposed only when two different kinds of signal agree**, or the owner says so. DB Cargo passes:
  "DB Cargo AG" on the first pages of all three freight files and `db-cargo-` in their names. DB Fernverkehr, DB
  Vertrieb, DB Dialog and DB Regio do not: entity strings only, and mixed on one page. Once a unit is proposed, a
  further source joins it on one signal (the DB Cargo deck has the name in its file name and no legal entity on
  its first pages).
- **A source without a unit tag belongs to the master.** That is a value, not "unknown". For audience and for the
  kind of document, no tag means unknown.
- **A dropped file has no host.** `get_it_from` in `example.json` is documentation. The run uses only `url` and
  `file` (`engine.ts:842-865`), and detection must not read it either, or the example flatters the app.
- **Every tag keeps its reason** (`scope_why`). The page shows it on hover and a question quotes it.
- **The author entry of a file is never stored or exported.** Three of the 24 PDFs carry a person's name there. It
  is matched against the cue words while measuring ("Deutsche Bahn Investor Relations" gives `investors`) and then
  dropped.
- **One scope per source.** A long document is labelled by its first page (`engine.ts:313-315`) and gets one tag.

### Context, age, or a real conflict

One pure function in a new `src/lib/context-question.ts`. It runs in `reanalyze` after `analyze()`
(`engine.ts:763-767`). The scoring is untouched. It finds the sources of each side through what is already stored:
option value → the token's candidate with that value (`Token.score_breakdown[].evidence`, `types.ts:132-142`) →
evidence rows → `source_ref`. Independent sources are counted as `analyze.ts:272-274` counts them.

1. **Always: describe the sides.** One sentence, `context.says`, shown under the reason and spoken: "A is in 6
   designed documents from 2024 to 2026. B is in 2 Word-made invoices, 2 system-printed documents and one undated
   form, from 2015 to 2023."
2. **Context.** An axis separates the sides when all of these hold:
   - one side (the override side) is confined to one value on that axis, or to sibling values of one parent
     (`office` and `system`);
   - no source of the other side carries that value;
   - the override side has two or more independent sources, or a guide states its value;
   - at most one source of a side has an *unknown* tag on that axis, and only if that side has three or more
     sources. It is named as the exception. A source with a *different known* tag breaks the pattern.
3. **Age.** The sides are separated in time when every dated source of one side is newer than every dated source of
   the other, and each side has at least one dated source.
4. **Verdict.**

| Context separates | Age separates | `verdict` | The question | Offers "each" |
| --- | --- | --- | --- | --- |
| yes | no | `context` | "Your X use A, your Y use B. Which one is right?" | yes |
| no | yes | `age` | "Your newer documents use B, the older ones A." | no |
| yes | yes | `either` | "Your Word files and tickets, all from 2023 or earlier, use B. Just older, or on purpose?" | yes |
| no | no | none | today's question, plus the sentence from step 1 | no |

The option order is **not** changed for an `age` verdict. Answers are stored by key (`types.ts:184`), and the avoid
list is computed from the key (`master-brand.ts:311-313`); swapping A and B would flip a stored answer. The
question says which side is newer. Making the newer value lead is a scoring change (recency), in phase 3.

What these rules give on the stored evidence. **Worked out by hand, not run**; the first task of step 1b is to turn
each row into a test on typed-in facts and to adjust the two thresholds if a row comes out wrong.

| Question | Sides | Verdict |
| --- | --- | --- |
| DB heading and body typeface | DB Sans: 2019, 2024. DB Neo Sans: three DB Cargo files and the 2025 passenger form | `age`. Not `unit`: the passenger form is master material on the DB Neo side |
| DB text colour, 11 files | `#231F20`: 6 designed files, 2024 to 2026. `#000000`: 2 office, 2 system, one unknown, 2015 to 2023 | `either` |
| DB text colour, with the 3 extras | the `#000000` side gains a 2026 ticket and two 2026 decks | `context` (channel) |
| Zalando primary colour | `#FF6900`: two partner documents and a 2026 investor fact sheet | none. The sentence names all three |
| Zalando heading typeface | one independent source per side | none |

### The third decision: "both are right, each in its context"

A context question takes the place of an A/B question; it never adds one, so the question budget
(`engine.ts:777-784`) is not used faster. Same two tiles, one more button, written out in full before the click:

> **Both, on purpose:** `#000000` in office and system documents, `#231F20` everywhere else.

The override side is the one confined to a context. If both sides are confined, the master is the side a brand
guideline backs, else the leading value. A small "the other way round" link swaps them.

Answer `"each"` in `answer()` (`engine.ts:969-1035`, a branch beside "both" at line 1021):

- the master token takes the master side's value, status `confirmed`;
- the other value becomes one `Variant` per context value, status `confirmed`, with `replaces` set;
- two rules, neither with a banned value: "Use `#231F20` for text." in `session.rules` with `banned: []`, and
  "Use `#000000` for text in office and system documents." in `session.scoped_rules` with `scope.channel`;
- two exemplars, both `good`, each naming its context;
- nothing goes on the avoid list. `master-brand.ts:311` already skips answers other than A and B.

By voice: `quickChoice` returns "both" for any sentence that contains the word (`engine.ts:1201`). It must return
"each" for "both, on purpose" and for "B is for the decks" when the question offers it, and `hearDecision`'s enum
(`engine.ts:1185`) gains `each`.

After every `reanalyze`, a new `reconcileVariants(session)` re-anchors each variant: by its `path` if a token there
still knows `replaces`, else by value, because a brand colour's path can move with a new source
(`analyze.ts:606-608`). A variant that now equals the master is removed (invariant 3). One that finds no token is
kept and listed for review, never deleted silently.

"Both are fine" stays as it is for questions without a context. Its verdict line becomes "Either is fine: kept
flexible, not checked."

**A second, smaller decision (phase 2): whose is it?** A master value whose whole evidence sits in one unit's
sources, while other sources exist (DB's `#5D6E2B`), gets one row in the brand file card: "Seen only in DB Cargo:
`#5D6E2B`. [DB Cargo's] [Everyone's] [Not a brand colour]". It is not an A/B question (`Question.options` is a pair,
`types.ts:179`); the click moves the value into a unit variant, confirms it on the master, or marks it an accident.

## 3. The flow, card by card

| Card | Change | Shown when | Phase | Files |
| --- | --- | --- | --- | --- |
| 1 Your company | Nothing asked. If the web research finds other domains that carry the company's name, one sentence: "I see dbcargo.com and bahn.de too. Give me a page or a file from each and I'll keep them apart." | such a domain is found | 2 | `engine.ts:92` (`setCompany`), `tavily.ts:106` |
| 2 Your files and pages | One line of small labels under each source name: `DB Cargo · German · designed document · Jan 2026`. Above the list one strip: "I sorted your sources: DB Cargo 4 · Deutsche Bahn 10. [Looks right] [It's all one brand]". A label is a button: pick another value already seen, or type a name | `contextsVisible(session)` | 1a read-only, 2 editable | `cards.tsx:339` (`UploadCard`, rows from line 400), new `src/components/context-chips.tsx`, new `src/app/api/context/route.ts` |
| 2, "Find my brand pages" | The list groups what it finds: "for investors: ir.…", "for candidates: karriere.…". The same page in another language is listed once with its languages instead of dropped | always, when found | 2 | `discover.ts:25`, `discover.ts:182`, `cards.tsx:209` |
| 2, by voice | "The Cargo ones are separate", "it's all one brand", "call it Freight": the fast model maps the sentence to an action and a unit id from fixed lists, as `hearPlan` does for documents (`engine.ts:1099`) | a strip is shown | 2 | `engine.ts:1210` (`hearUpload`) |
| 3 Documents you need | Grouped by who they are for: "DB Cargo: price list, terms, service catalogue · Deutsche Bahn: invoice, ticket, form". Each confirmed unit is classified on its own, two model calls per unit | a unit or audience is confirmed | 2 | `taxonomy.ts:25`, `taxonomy.ts:98`, `cards.tsx:146` |
| 4 Which one is right? | The sentence about the sides. The third button when a context separates | the question carries `context` | 1b, 1c | `cards.tsx:516` (buttons at 549, verdict at 559), `engine.ts:969`, `engine.ts:1170`, `engine.ts:1199`, `src/app/api/answer/route.ts:9`, `src/app/page.tsx:249` |
| 5 Rules your guide states | Each rule or voice candidate shows the scope of its source: "for everyone" for a guide, "DB Cargo" for a unit's guide, "for investors" for an investor page. One click narrows or widens it before confirming | the source has a scope other than the master | 2 | `cards.tsx:682`, `guide-rules.ts:862-877`, `engine.ts:489-515`, `src/lib/rule-decisions.ts:39` |
| 6 Design systems | Each tile says what it was built for: "Presentation · office documents". A document that a unit's variant touches is listed once more: "Presentation · DB Cargo" | a variant touches the document | 2, 3 | `cards.tsx:845`, `design-system.ts:426` |
| 7 Your brand file | A table "Where your brand differs", one row per confirmed variant, and under it "Seen in one part only" with the whose-is-it buttons. A download per context | a variant exists | 1c the table, 2 the rows, 3 the downloads | `cards.tsx:718`, `src/components/brand-sheet.tsx` |

**Naming and confirming without forms.** Code proposes a unit's name from the entity string, the host or the
account handle. The owner confirms the whole sorting with one click, renames by clicking the name or saying "call
it Freight", and moves a source by clicking its label. Audiences come from the fixed list and are never typed. A
unit exists only after "Looks right", a moved label, or an "each" answer.

**How a small company never sees it.** One function, `contextsVisible(session)`: true only when a unit is proposed,
or a second audience or a second language has at least two sources. Channel alone never opens the strip, because
almost every company has a website and a PDF. When it is false, no strip and no labels are rendered,
`session.units` stays unset, and the file has no `variants` key. Two things can still change for a small company,
both inside a question it would have been asked anyway: the sentence about the sides, and, when two or more of its
office documents agree against its website, the third button. For telli's known body-typeface question (one
Arial PDF against the website, `README.md:287`) nothing changes: one document is not a context.

## 4. Outputs

### `master_brand.json`

The contract fields stay the master. One new top-level key, `variants`, left out in strict mode
(`master-brand.ts:351`) and when there is nothing to say:

```json
"variants": {
  "schema": "markedown.variants/v0.1",
  "units": [{ "id": "db-cargo", "name": "DB Cargo", "parent": null, "inherits": "all", "status": "confirmed", "sources": 4 }],
  "audiences": ["customers", "investors"],
  "channels": ["document", "office", "system"],
  "locales": ["de", "en"],
  "falls_back": { "channel": { "office": "document", "system": "document" } },
  "precedence": { "look": ["unit", "channel", "locale", "audience"], "voice": ["audience", "locale", "unit", "channel"] },
  "overlays": [
    { "scope": { "channel": "office" }, "set": { "visuals.colors.text_primary": "#000000" },
      "status": "confirmed", "confirmed_by": "onboarding user", "sources": ["db-bahncard-rechnung-2023-04-redacted.pdf"] }
  ],
  "observed": [
    { "scope": { "unit": "db-cargo" }, "field": "visuals.colors.secondary", "value": "#5D6E2B",
      "sources": ["db-cargo-agb-2026-en.pdf"], "note": "Seen in this unit's sources only. Not applied." }
  ],
  "rules": [{ "statement": "Use #000000 for text in office and system documents.", "scope": { "channel": ["office", "system"] } }]
}
```

- `set` uses the contract's own dotted paths, so applying an overlay is a deep set on fields readers already read.
- Only confirmed overlays, or ones a guide for that context states, are in `overlays`. `observed` is never applied.
- `onboarding.sources[]` gains `scope`, `source_date` and `made_with` (`master-brand.ts:412`). The brand file gains
  them too, plus the source's address, which it lacks (`profile.ts:42-49`), and `scoped_rules` and `variants`
  beside `tokens` and `rules`, which stay master only (`profile.ts:50-51`). `default_locale` (`profile.ts:24`)
  becomes the language most sources are written in.

**Why top level and not under `onboarding`.** The platform rebuilds `onboarding` from ten known keys when it loads
a brand (`platform/src/lib/seed.ts:21-48`) and writes the result back on save (`platform/src/lib/db.ts:102`). Any
other key under `onboarding` is lost on its first save. Top-level keys pass through (`...raw`, `seed.ts:31`). The
generator's model allows extra top-level keys (`presentation/src/models/brand.py:1714`) and extra keys on a source
(`brand.py:1643`). It is still a second top-level key beside `onboarding`, and the team has to agree to it
(`README.md:205` records the same agreement for `onboarding`).

### `resolve(brand, { unit, audience, channel, locale, doc_type })`

A pure function in a new `src/lib/resolve.ts`, short enough to port to Python.

1. **Normalise.** An unknown unit or audience is dropped and named in `unknown`. Without a channel, the channel of
   `doc_type` is used, from a fixed table of the formats in `data/document-archetypes.json` (slides → `office`,
   social → `social`, large-format → `advert`, screen-doc and email → `web`, the rest → `document`). Each axis has
   a chain: the unit and its parents; `office` → `document`; `de-AT` → `de`.
2. **Match.** An overlay matches when every axis it names is in the request's chain for that axis. An overlay that
   names an axis the request leaves out does not match.
3. **Pick, per field.** Compare the matching overlays axis by axis in the order `precedence` gives for the field's
   group, most important axis first. On one axis, a nearer link of the chain beats a farther one, and naming the
   axis beats not naming it.
   - look (colours, typefaces, sizes, logo): unit, channel, locale, audience;
   - voice (tone, form of address, audience line, keywords): audience, locale, unit, channel.
4. **Gate.** Only `confirmed` and `declared` count.
5. **Fall back.** No match: the master value. Master empty: `null`. For the look, the unit chain stops at the first
   unit with `inherits: "none"`.
6. **Say so.** Return `{ brand, applied, fell_back, ambiguous, unknown }`. `ambiguous` lists a loser that names an
   axis value the winner does not: neither is more specific, and the order decided.
7. **Rules.** The master's rules plus the scoped rules that match. A scoped rule on the same token
   (`check_spec.token`, `engine.ts:1001`) replaces the master's rule for that token.
8. **Documents.** The master's plan, plus and minus what the chain adds and removes.

Why two orders: the look belongs to the unit, and a channel difference is technical (a deck cannot use the print
font). Voice follows who is spoken to, then the language, because the form of address is a property of the
language. The voice order is a judgement and the first question for the owner below.

| Request | Field | Result |
| --- | --- | --- |
| `{}` | any | the master |
| DB, `{ doc_type: "presentation" }` | text colour | `#000000`, from `{ channel: office }` |
| DB, `{ unit: "db-cargo", locale: "de" }` | primary colour | the master red; `fell_back: ["unit", "locale"]` |
| DB, `{ unit: "db-infrago" }`, unit set to `inherits: "none"`, nothing in its own sources | primary colour | `null`. It is not painted DB red |
| `{ unit: "db-cargo", audience: "investors" }`, both with a tone | tone of voice | the investors tone, and `ambiguous` names the DB Cargo tone |

**For a reader that cannot resolve:** `GET /api/master-brand?sessionId=…&unit=db-cargo&channel=office`
(`src/app/api/master-brand/route.ts:16-27`) returns the plain contract with the overlays applied and
`onboarding.resolved_for`. Root `field_status` stays strings, as the generator's loader types it
(`brand.py:1685`). The generator loads one file path (`presentation/src/context/brand_store.py:350-360`), so a
resolved file works there with no change.

### Design systems (phase 2 and 3)

- `resolveBrand` (`design-system.ts:143`) takes a scope and reads through `resolve`.
- **A channel never adds a file.** Every planned document has one channel, from its format. "presentation" is
  simply built with the office values. File names stay `<doc>.json`, which is what the generator loads next to
  the brand file (`presentation/src/design_tools/brand_context.py:350-372`).
- A unit or an audience adds a file only where a confirmed variant changes a value that document uses:
  `presentation--db-cargo.json`, listed in `index.json` with `variant_of` and `scope`.
- Each file gains `document.scope` and `document.resolved_from`.
- Drift in the owner's examples (`design-system.ts:304-311`) is measured against the values resolved for that
  example's scope. A DB deck in DB Neo Office is then no drift.

### Units as brands of their own (phase 3)

A confirmed unit is also written as a brand row: `brand_id: "deutsche-bahn--db-cargo"`, values resolved, with
`parent_id` and `inheritance_mode` as BUILD_PLAN names them. The id passes the generator's check
(`presentation/src/security.py:94-106`) and the v2 pattern (`^[a-z0-9][a-z0-9-]*$`, `master-brand-v2.ts:1418`).
The platform lists brands by row (`platform/src/lib/db.ts:15-32`) and loads design systems by brand id
(`platform/src/app/api/design-systems/route.ts:11-40`), so DB Cargo appears there with no platform change.
`persist` syncs one brand row per save (`engine.ts:48-72`, `src/lib/clickhouse.ts:357`); it would write one more
per unit.

### The v2 format (phase 3)

`modes` holds overrides for `theme` and `medium` (`master-brand-v2.ts:921`), its schema accepts further axes
(`../research/spark/schema/master_brand.v2.schema.json`, `modes.additionalProperties`), and the self-check walks
every mode (`master-brand-v2.ts:1223-1227`). Single-axis overlays become `modes.unit`, `modes.audience`,
`modes.channel`, `modes.locale`. Overlays on two axes stay in `variants` only. One schema change is needed:
`$defs.scope` forbids extra keys, so `unit`, `audience`, `channel` and `locale` must be added there.

## 5. Checks and evaluation

Tests (`node --test`, no model, no network):

| File | Checks |
| --- | --- |
| new `tests/extraction/scope.test.ts` | `tagSource` on the facts of the real files, typed in as text, metadata and name: the three freight files give `unit: db-cargo`; the passenger files give no unit; language, channel and date as in the tables above; a telli set gives no unit and one audience; an author's name is in no output |
| new `tests/extraction/context-question.test.ts` | The verdict table on built evidence, and the five hand-worked rows above |
| new `tests/extraction/resolve.test.ts` | The seven invariants; both precedence orders; the chains; `ambiguous`; a scoped rule replaces the master's rule for the same token |
| `tests/extraction/brand-file.test.ts` (add) | Answering `each` writes a variant, two rules and no avoided value; a second analysis keeps the variant; strict output has no `variants` |

Example sets:

- **Keep `deutsche-bahn` as it is.** Its `expected.json` says the portal red must not appear; that stays true.
- **Add `deutsche-bahn-group`:** the 14 files, one `dbcargo.com` page, one investor-relations page and the three
  Marketingportal pages. This is the set that shows units and channels. Its documents stay local, like the others.
- **Hand-tag the sources** in each `example.json` (`"scope"` per source, from the README's sender column). The run
  does not read it.
- **Add to `expected.json`**, read by `score` (`scripts/score-example.mjs:46`), which today reads only
  `output/master_brand.json` (`score-example.mjs:72`) and would also read `brand-file.json` for the tags:

```json
"contexts": {
  "units_proposed": ["db-cargo"],
  "units_not_proposed": ["db-fernverkehr", "db-vertrieb", "db-dialog", "db-regio"],
  "source_scopes": {
    "db-cargo-agb-2026-en.pdf": { "unit": "db-cargo", "locale": "en", "channel": "document" },
    "db-bahncard-rechnung-2023-04-redacted.pdf": { "locale": "de", "channel": "office" },
    "db-online-ticket-2015-11-redacted.pdf": { "locale": "de", "channel": "system" }
  },
  "verdicts": { "font.heading": "age", "font.body": "age", "color.text": "either" },
  "no_variant": ["font.heading", "font.body", "color.primary"],
  "not_master_from_one_unit": ["visuals.colors.secondary"],
  "resolve": [{ "want": { "channel": "system" }, "field": "visuals.colors.text_primary", "is": "#000000", "after_answer": "each" }]
}
```

  For Zalando: no unit; the fact sheet and the deck `investors`; the supplier guide `partners`, `de`; no verdict on
  the primary colour; `no_variant: ["color.primary", "font.heading"]`. For telli: `"contexts": { "absent": true }`.

How variant separation is scored, printed per set by `npm run score`:

| Score | Meaning | Target |
| --- | --- | --- |
| Tags | per axis: how many sources are tagged, and how many of the tagged ones match the hand tags. Coverage and precision, two numbers | reported; under 10 % wrong before the labels become editable |
| Units | the proposed set against the expected one. A unit proposed that should not be counts double: it costs the owner a correction | equal |
| Verdicts | each known question is context, age, either or none as expected | all |
| False suggestions | a variant, or an "each" offer, on a `no_variant` path | 0, a hard fail |
| Leaks | a master field whose evidence comes from one unit or one audience only, while others exist | listed; DB's secondary colour is one today |
| Resolve | the listed requests return the listed values; the empty request returns the master | all |
| Question count | questions asked, against the stored runs (4 asked and 1 parked in each) | not higher |
| Drift after resolving | `drift_in_examples` in the design-system index, before and after | falls where a variant was confirmed, rises nowhere |

## 6. Phases

### Phase 1: tag, explain, one new answer (one night; code only)

| Step | What | Files | Done when |
| --- | --- | --- | --- |
| 1a, about 1.5 h | `scope.ts` with `tagSource`. `Measurement.meta`. The four new fields on `SourceFile`, set in `register`, with a backfill at the start of `reanalyze` for sessions stored before. `Evidence.scope` copied after each analysis. One read-only line of labels per source, behind `contextsVisible`. Tags in `onboarding.sources[]` and in the brand file | new `src/lib/scope.ts`, new `data/context-hints.json`, `measure.ts`, `office.ts`, `types.ts:69`, `types.ts:108`, `engine.ts:303`, `engine.ts:757`, `cards.tsx:400`, `master-brand.ts:412`, `profile.ts:42`, new `tests/extraction/scope.test.ts` | the DB freight files show "DB Cargo"; telli shows nothing new |
| 1b, about 1 h | The verdict function. `Question.context`. The sentence about the sides under each question and in the guide's speech | new `src/lib/context-question.ts`, `types.ts:172`, `engine.ts:763`, `cards.tsx:516`, new test | the DB typeface question says which side is newer; the Zalando primary question names all three sources of B |
| 1c, 2 to 2.5 h | The answer `each`. `Session.variants` and `scoped_rules`. `reconcileVariants`. The third button and its verdict line. `variants` in `master_brand.json`. `resolve()` and the `unit`, `audience`, `channel`, `locale` parameters on `/api/master-brand` | `types.ts:184`, `types.ts:195`, `types.ts:225`, `engine.ts:969`, `engine.ts:1170`, `engine.ts:1199`, `src/app/api/answer/route.ts:9`, `src/app/api/master-brand/route.ts`, `cards.tsx:549`, `page.tsx:249`, `master-brand.ts:351`, new `src/lib/resolve.ts`, two tests | with the 14 DB files: answer "each" on the text colour, and `?channel=system` returns `#000000` while the plain file still says `#231F20` |

`analyze.ts` is not edited in phase 1. Shared files get small edits only; the logic is in three new files.

### Phase 2: units, and what pooling hides (two to three days)

- **Units.** Proposals from two kinds of signal. The strip and editable labels on card 2, by click and by voice.
  New route `src/app/api/context/route.ts`; the implementer reads
  `node_modules/next/dist/docs/01-app/01-getting-started/15-route-handlers.md` first, as `AGENTS.md` asks.
- **An analysis per context, without a second scorer.** `analyze()` is a pure function over a list of files
  (`analyze.ts:319`). Run it once for all, and once per context value that has two or more independent sources, in
  a new `src/lib/scope-analysis.ts`. Where a context's leader differs from the master's (5 ΔE00 or more, or another
  family) and two of its sources agree, record an `observed` variant and ask one context question. This is how DB
  Neo Office in the decks is found. No model.
- **Whose is it?** The rows for values seen in one unit only.
- **Rules and voice carry a scope.** A candidate takes its source's scope (`guide-rules.ts:862-877`,
  `engine.ts:489-515`); confirming a scoped voice fact writes a `voice` variant instead of `session.voice`
  (`rule-decisions.ts:39`). The form of address ("du" or "Sie") is counted per language by code.
- **The document plan per unit**, and plan items with a scope.
- **Design systems use the values of their channel**; drift against resolved values.
- **Sources by audience** in `discover.ts`; other domains that carry the company's name (`tavily.ts:69` searches
  one domain today); the Instagram handle; the audience pick in the label call, after it is measured.

### Phase 3: outputs for the other apps, and countries (two to three days, with the platform and generator owners)

- Units as brand rows in ClickHouse; design-system files per unit; a logo per unit where the crops differ.
- Units with `inherits: "none"` are analysed apart: their files are left out of the master pool in `reanalyze`.
- `modes.*` in the v2 file; the schema's `scope` extended.
- The platform shows a context switch; the generator takes a context argument or keeps reading resolved files.
- Locale as language and country; country sites from `hreflang` and country domains; `lang` from the page script.
- Voice per language and audience from the company's own copy. This depends on extraction-v2 step 4
  (`docs/plans/extraction-v2.md:125-130`) and inherits its warning: not measured anywhere yet.
- Recency as a factor in `addRow` (`analyze.ts:213`), `0.5^(age_months / 24)` from BUILD_PLAN §5
  (`BUILD_PLAN.md:265`), 1 when no date is known, behind a flag. It changes every share, so it lands only with
  all examples re-scored.

### Stored sessions

A session is one JSON payload per save, read back as it is (`clickhouse.ts:184`, `clickhouse.ts:193-203`,
`src/lib/store.ts:62-69`); tests use an in-memory copy (`store.ts:14-18`). It has no version field
(`types.ts:225-245`). Every new field is optional, so nothing has to be rewritten.

- Evidence, tokens and questions are rebuilt on every analysis (`engine.ts:763-766`); they pick the new fields up
  on the next upload or on `npm run reanalyze`.
- The backfill tags old sources from what is stored: the address, the name and the stored measurement's text. The
  file's metadata needs the stored upload, which exists for files (`engine.ts:305`). Where it is gone,
  `source_date` and `made_with` stay empty and those sources never separate by age.
- `variants` and `scoped_rules` are not rebuilt by `analyze`, so they survive a re-analysis by construction.
- A question answered "both" before this change stays `flexible`. It is not turned into a variant.
- Older code that loads a newer session ignores the new arrays and still exports a correct master.
- `local-examples/*/output/` needs a fresh run after phase 1, as after every change to the outputs.

## Risks

| Risk | What limits it |
| --- | --- |
| Forked values bring back the drift the app exists to find (`BUILD_PLAN.md:225`) | A variant exists only after the owner says "on purpose", or a guide states it, and needs two agreeing sources. Code alone never forks |
| Age mistaken for context | The age test runs on every question; when both separate, the question offers both readings. A missing date counts as unknown |
| A wrong tag | It changes wording, not values. The reason is shown, and the label is one click to fix from phase 2 |
| The hand-worked verdicts are wrong | They become tests before any wording ships; "false suggestions" is a hard fail in the score |
| Too many units proposed | Two kinds of signal must agree; `units_not_proposed` is scored |
| One family under two names looks like two contexts (Zalando's heading typeface) | Two independent sources per side are required. Name matching itself is extraction-v2's subject |
| Thin evidence per context | The per-context pass needs two independent sources or a guide; its results are `observed` |
| Combinations | Variants exist only where confirmed. Combinations are resolved on request, never built in advance |
| The platform drops `variants` on save | Top level avoids the known rebuild (`seed.ts:31`); check once with a real save before phase 3 |
| Edits in the platform on a unit's own brand row would drift from the master | Until the platform knows `parent_id`, those rows should be read-only there |
| Other agents moving the same files | Phase 1 touches shared files with small edits; the Instagram work only has to put the handle on the source |

## What I would not do

- **Split the pool by unit from the start.** The DB files show units agreeing on red and typeface. Splitting first
  would ask the owner the same question once per unit.
- **Treat every legal entity as a unit.**
- **Let a model name a unit or decide that a difference is on purpose.**
- **Make a variant from one document**, or from two documents with two different values.
- **Put a variant value into the flat contract fields**, or a scoped rule into `session.rules`.
- **Swap A and B** to make the newer value lead.
- **Feed `get_it_from` into detection**, or store a file's author entry.
- **Build every unit × audience × channel × language file in advance.**

## Design choices

Where two designs were on the table, the one taken and why.

| Point | Taken | Not taken | Why |
| --- | --- | --- | --- |
| Where scoped values are stored | `session.variants`, an array of its own | a `variants[]` list nested on each token | `analyze` rebuilds every token (`engine.ts:765`) and restores five named fields (`analyze.ts:632`). Nested variants would need an edit there and can be lost. A separate array survives by construction |
| Where scoped rules are stored | `session.scoped_rules` | `session.rules` with a wider scope | The master file exports every confirmed rule flat (`master-brand.ts:347`), and the generator reads every confirmed rule of a brand file (`brand_store.py:195-203`) |
| The output key | top-level `variants` | `onboarding.variants` | The platform rebuilds `onboarding` from ten keys (`seed.ts:21-48`). Named `variants` because `context` is taken twice already |
| Channel values | the owner's four, plus `office` and `system` as kinds of `document` | the owner's four only | The DB files differ exactly along that line |
| Precedence | two orders, look and voice, with an ambiguity flag | one order, fewer axes first | A master-level audience overlay says nothing about a unit's look. The orders are written into the file, so a reader does not hard-code them |
| When a context is suggested | every source of the side carries the value; one *unknown* tag is tolerated | one exception of any kind under 20 % of the side's weight | The looser rule would suggest "on purpose, for DB Cargo" on the body typeface: the passenger form holds 19 % of the DB Neo Sans side |
| Which side is the master after "each" | the side not confined to a context; if both are confined, the guide-backed side, else the leader | always A | DB's designed documents and its office documents are both confined; the button says which is which and can be swapped |
| The newer value leads | later, by recency in the scoring | swap A and B now | Answers and the avoid list are stored by key |
| The first phase | tags, wording, the answer and the output, in three steps | tags and wording only | The answer is what removes a wrong ban. Tags and wording alone are the stopping point after 1b |
| Units with a look of their own | `inherits: "none"`, in phase 3 | every unit inherits | DB names DB InfraGO as exactly that case |

## What was checked for this plan, and what was not

- Read: the files named in the task, both example sets with their outputs, the platform's loader and save, the
  generator's model, loader and brand-file converter, the v2 schema.
- Measured read-only with the app's MuPDF: creator, producer and creation date of all 24 example PDFs; fonts and
  text colours of the three extra DB files; legal-entity names on the first three pages of the 14 DB files.
  Per-side source shares were computed from the stored `brand-file.json`.
- The dev server on port 3111 answered `/api/health`. No company lookup and no model call was made.
- **Not run:** any of the proposed code. The verdicts are worked out by hand from stored evidence that is older
  than the current code. The hours are estimates.
- **Not checked:** every code path in the platform that saves a brand; whether Zalando's partner documents are
  outdated or deliberate, which is exactly what the new question asks the owner.

## Notes for the README (a later step writes it)

- New section "One company, several contexts": the four axes, what a tag is read from, that a tag changes wording
  and not values, the verdict table, the "each" answer.
- "How a question is decided" (`README.md:137`): add the context and age check that runs after the scoring.
  Correct "A value that turns up in a different source than the leader is drift, and is asked" (`README.md:164`):
  it is asked, with where each side comes from, and may be a context.
- "Output 1": the `variants` key, `resolve()` with its two orders, the `unit`, `audience`, `channel`, `locale`
  parameters, and that strict mode leaves `variants` out.
- "Known limits": replace the line about "both" (`README.md:328`). Add: one scope per source; a dropped file has no
  host; no variant from a single source; a file's date is its export date; only German and English are recognised.
- `README.md:135` says uploaded files stay in `.data/`; `src/lib/store.ts:1-3` says sessions and files go to
  ClickHouse. One of the two needs correcting.
- No new environment variable and no new npm dependency in phase 1.

## Open questions for the owner

1. **Voice when a unit and an audience both have one.** Proposed: the audience wins and the result is flagged
   ambiguous. Or the unit first?
2. **A second top-level key, `variants`, in `master_brand.json`.** Agreed with the owners of `platform` and
   `presentation`? The alternative is `onboarding.variants` plus a one-line change in the platform so it keeps
   keys it does not know.
3. **BUILD_PLAN says "never a forked token".** This plan forks on your explicit answer, or on a guide that states
   the value for that context. Agreed? And may a unit's own guide set a variant without a question, marked
   `declared`?
4. **Two more channel values than your notes list:** `office` and `system`. Keep them, or fold them into
   `document`?
5. **Is an invoice `office` or `system`?** DB's BahnCard invoice is a Word template filled by a server. The plan
   tags by the template tool. Per document on the plan, or one rule?
6. **Units as brands of their own in the platform, or one brand with a switch?** The plan assumes brands of their
   own, because that works today.
7. **Audiences:** the six fixed ones, or may you add names ("regulators", "municipalities")?
8. **Country without language** ("Switzerland, whatever the language") does not fit one locale tag. Needed now?
9. **Does the generator take a context** (unit, audience), or does the platform hand it a resolved file?
10. **Who hand-tags the sources** for `expected.json`? About 40 across the three sets, 20 minutes with the READMEs
    open; the tables above are a start.
