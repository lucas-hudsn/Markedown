# 07 · The target output: `master_brand.json` v2

*Research agent 7 of 8, Sat 28 Nov 2026. Analysis and a proposal; no product code was changed.*

**Files that belong to this note**

| File | What |
|---|---|
| [schema/master_brand.v2.schema.json](schema/master_brand.v2.schema.json) | JSON Schema, draft 2020-12 |
| [schema/telli.v2.example.json](schema/telli.v2.example.json) | Fully worked example for telli (150 tokens, 109 KB pretty-printed, 66.5 KB minified) |
| [schema/derive_reference.py](schema/derive_reference.py) | The script that built the example from the two real telli outputs. Standard library only. It is the reference implementation of §3 and §5 |

**Result in one paragraph.** The v1 contract is seven colours, three font names and three sizes, and the generator fills every `null` with a Tailwind-flavoured default and then saves that default back to disk as if it were the brand. v2 keeps every v1 key where it is, makes the visual ones never-null by deterministic derivation, and adds a DTCG 2025.10 `tokens` tree in three tiers where every token says whether it is a brand fact (`confirmed`, `declared`, `measured`) or a guess (`derived`, `defaulted`) and by which rule. The telli example validates against the schema (0 errors), loads unchanged in the generator's real Pydantic model, and scores 67/100 with a list of what to supply next.

---

## 0. What was verified and what is assumed

| Claim | How it was checked |
|---|---|
| Which fields the generator reads and what it defaults | Read with `git show origin/mvp/agentic-presentation-generator:<path>` (`src/models/brand.py`, `kit_builder.py`, `consistency_tools.py`, `html_deck.py`, `slide_designer.py`, `brand_critic.py`, `qontext_client.py`, `brand_store.py`, `planner.py`, `visual_editor.py`). No branch was checked out |
| The generator changes 8 fields of telli's v1 file on load | **Run**: `BrandMaster.model_validate()` of the real model on `telli/output/master_brand.json`, in a scratch venv |
| v2 is backward compatible | **Run**: the same model loads `telli.v2.example.json`; every v2 key survives `model_dump()`; the flat extras are reachable with `getattr` |
| The generator's Google Fonts URL fails for telli | **Fetched**: the URL `html_deck.py` builds (`…css2?family=ABC+Diatype:wght@600;700;800&family=ABC+Diatype:wght@400;500;600…`) returns HTTP 400, and so does `family=ABC+Diatype:wght@400` alone. The same URL shape with Inter returns CSS, so the cause is the family, not the duplicate. The v2 `font_css_url` returns CSS for Inter 400/500/700 and Source Serif 4 400 |
| The example validates | **Run**: `jsonschema` 4.26, `Draft202012Validator` with format checks: 0 errors; 15 of 15 deliberate mutations rejected; 85 alias uses resolve in all 5 mode contexts |
| DTCG facts | Read on designtokens.org (URLs in §8). There is **no official JSON Schema** for the format (the spec has an editor's note that one is being explored), so "valid DTCG" here means "passes our schema, which encodes the 2025.10 rules". It was not run through a third-party validator |
| DESIGN.md rules | Taken from `ONBOARDING_RULES.md` and `research/designspecs/export-profile.md` in the parent folder. I did **not** re-read the spec on GitHub and did **not** run `designmd lint`; the DESIGN.md projection in §4b is unlinted |
| ABC Diatype and Tiempos Text are commercial faces | Assumption from general knowledge. What is verified is only that Google Fonts does not serve "ABC Diatype" |
| The font-class table (Diatype = sans, Tiempos = serif) and the substitutes (Inter, Source Serif 4) | **Not in the telli outputs.** A two-row static table I wrote. Marked `defaulted` + `needs_confirmation` everywhere it is used |
| Weights in the scores (§5) and thresholds in the derivations (§3) | My choice. Not validated against anything |
| PPTX | There is no PPTX exporter on the generator branch (only the README mentions one). §4d is a design, not a description |

---

## 1. Gap analysis

### 1.1 Field by field

"Reads" names where the generator uses the value. "Default" is what `src/models/brand.py` substitutes for `null`/empty. DTCG = Design Tokens Format Module 2025.10. DESIGN.md = `@google/design.md` 0.4.0 keys per our export profile.

| Contract field | Onboarding fills today (telli) | Generator reads → default when null | DTCG | DESIGN.md | Gap |
|---|---|---|---|---|---|
| `brand_id` | slug of the name: `telli` | file paths, deck ids. Required | — | — | none |
| `source_url` | the website, else `null` | closing-slide CTA link, Qontext → **`https://example.com`** | — | scalar `source` | a null links the deck to example.com |
| `updated_at` | session time | Qontext md. `save_brand()` overwrites it | — | scalar `updated` | two writers (§1.4) |
| `identity.name` | company name | everywhere → `"Unnamed Brand"` | — | `name` | none |
| `identity.tagline` | stated tagline, else largest website headline (`website_headline`) | hero pill, planner → `""`, then **`onboarding.summary` cut to 85 characters** | — | `description` / Overview | a model-written summary becomes the tagline |
| `identity.mission` | sentence under "Mission", verbatim, else null | quote slide → `""`, then **`onboarding.summary`**, then a stock sentence in `planner.py:98` | — | Overview | same |
| `identity.target_audience` | **always null** | quote role, planner, kit → **`"{category} & {sector} customers"`** built from the sector | — | Overview | telli becomes "AI company & Technology, media and communications customers". The sector of a company is not its audience |
| `identity.tone_of_voice` | **always `[]`** | every prompt, speaker notes, critic text → **`["authoritative","concise","forward-looking"]`** | — | Voice section (prose) | invented voice, stated as fact in the critic's feedback |
| `identity.keywords` | **always `[]`** | planner slide text "Core pillars: …" → **the three sector strings, lower-cased** | — | — | telli's deck says "Core pillars: ai company, software and digital products, …" |
| `colors.primary` | token `color.primary` (`#004FE1`, declared) | CSS var, dark-slide background, image prompts → `#0F172A` | `color` | `primary` | text on it is hard-coded `#FFFFFF` |
| `colors.secondary` | named secondary, else the declared colour after the primary (`palette_order`) | gradient end, badge background, highlights → **`#3B82F6`** | `color` | `secondary` | the role is a guess; badge text is hard-coded white (4.35:1 on telli's Medium blue) |
| `colors.accent` | token `color.accent` (`#FF480B`) | pills, bullets, metrics, card top border, CTA → **`#F59E0B`** | `color` | `tertiary` | text on it is hard-coded `#0F172A`; `.brand-btn-primary` puts primary on accent (1.93:1 for telli) |
| `colors.background` | declared, else the light neutral with most area | light slide → `#FFFFFF` | `color` | `background` | none |
| `colors.surface` | declared (`#FFFFFF`, share 0.09) | cards → `#F8FAFC` | `color` | `surface` | confidence is not carried |
| `colors.text_primary` | token `color.text` (`#252525`, confirmed) | light-slide text → `#0F172A` | `color` | `on-surface` | none |
| `colors.text_secondary` | next most-used text colour if share ≥ 0.1, else **null** (telli) | muted text → **`#475569`** (cool slate on telli's warm off-white) | `color` | `on-surface-variant` | off-brand default; and when it *is* measured nothing checks its contrast |
| `typography.heading_font` | token `font.heading` (ABC Diatype, `flexible`) | CSS var with fixed stack `'X', system-ui, sans-serif`; Google Fonts URL with **weights 600;700;800** → `Inter` | `fontFamily` | `fontFamily` | one field for all headings: telli's Heading 1 is Tiempos Text. Fonts URL returns 400. Weights are not the brand's (400/500) |
| `typography.body_font` | token `font.body` | same, weights 400;500;600 → `Plus Jakarta Sans` | `fontFamily` | `fontFamily` | same |
| `typography.mono_font` | **always null** | card metrics, badges → **`JetBrains Mono`**; the deck never loads it, so it renders as the system `monospace` | `fontFamily` | — | every KPI number and badge is set in a face the brand never chose |
| `scale.h1` / `h2` / `body` | declared scale rows, else largest heading / most common body, **in the unit of the source** (px or pt) | straight into CSS `font-size` → `3.0rem` / `2.25rem` / `1.125rem` | `dimension` (px, rem only) | `fontSize` (px, em, rem) | three units in one field. A PDF-only brand gives `10.5pt` body on a slide (14 px). Line height and weight are hard-coded (800/1.12, 700/1.18) |
| `assets.logo_light` / `logo_dark` | **always null** | image-edit prompts → `null`, then the text `"{name} Logo"`; slides show the name as a text watermark | — | prose + `@path` | not extracted; "for light backgrounds" is the only definition |
| `assets.favicon` | always null | not read | — | — | unused |
| `assets.hero_images` | always `[]` | first image on hero/feature slides → `[]` | — | — | none |
| `assets.generated_assets` | `[]` | appended by the visual editor | — | — | written by the generator, overwritten by onboarding (§1.4) |
| `layout.border_radius` | **always null** | CSS var, used in `calc(var(--brand-border-radius) * 2)`, image prompt → **`8px`** | `dimension` | `rounded.DEFAULT` | must be one CSS length; default not flagged |
| `layout.style_archetype` | **always null** | image prompt "style=…", slide rationale, Qontext → **`minimal-technical`** | — | Overview prose | free string, three examples in a docstring, no code branches on it |
| `layout.density` | **always null** | Qontext md and the kit export only → **`balanced`** | — | Overview prose | `Literal[...] \| str`, i.e. any string; nothing reads it |
| `learned.presentation_rules` | `statement` of each confirmed rule | LLM prompts as text | — | Do's and Don'ts | the critic does not check them; `check_spec` is lost |
| `learned.visual_edit_rules` | `[]` | image prompts → "clean studio composition" | — | — | none |
| `onboarding.summary`, `sector` | model summary, taxonomy | backfills tagline, mission, audience, keywords | — | Overview | see identity rows |
| `onboarding.field_status` | 8 status words per field | kit shows a badge for `confirmed`, `measured`, `flexible`; Qontext lists `confirmed`, `measured` | `$extensions` | `provenance.json` | **`declared`, `palette_order`, `website_headline`, `open_question`, `not_found` are dropped.** telli's primary is `declared`, so it carries no badge at all |
| `onboarding.avoid` | values the owner rejected | critic: substring match on slide **text**; image prompt negatives | — | Do's and Don'ts | never compared with rendered colours or fonts |
| `onboarding.open_questions` | a count | typed `int` | — | Known Gaps | must stay a number |
| `onboarding.palette` (16 named colours) | yes | **not read** | `color` group | custom colour names | 10 of telli's 16 colours never reach a deck (the flat keys hold 6) |
| `onboarding.type_scale` (10 levels with weight and line height) | yes | **not read** | `typography` | `typography` | 7 of 10 levels, all weights and line heights unused |
| `onboarding.vision`, `open_question_details`, `sources[].url/kind/labelled_as` | yes | not read (kept as extras) | — | — | — |
| `onboarding.document_plan`, `sources[].name/pages`, `rule_set_version` | yes | Qontext md, kit header | — | `brandos-rule-set` | none |

**Not in the contract at all:** text colour per fill (on-colours), font weights, line heights, letter spacing, where to load a font and its fallback, light/dark and print values, chart colours, spacing, logo rules, evidence for voice, machine-checkable rules, any provenance the generator acts on.

### 1.2 Where a null silently becomes an off-brand value

Run of the generator's own loader on the real telli v1 file:

```
identity.target_audience   None -> 'AI company & Technology, media and communications customers'
identity.tone_of_voice     []   -> ['authoritative', 'concise', 'forward-looking']
identity.keywords          []   -> ['ai company', 'software and digital products', 'technology, media and communications']
visuals.colors.text_secondary        None -> '#475569'
visuals.typography.mono_font         None -> 'JetBrains Mono'
visuals.layout_preferences.border_radius    None -> '8px'
visuals.layout_preferences.style_archetype  None -> 'minimal-technical'
visuals.layout_preferences.density          None -> 'balanced'
```

Three things make this worse than a default:

1. **The default is saved as the brand.** `brand_store.save_brand()` writes `brand.model_dump()`. After the first dashboard patch or `/api/brand/sync`, `data/master_brand.json` holds `#475569` and "authoritative" with nothing to tell them from measured values. `onboarding.field_status` still says `not_found`, but no code compares the two.
2. **The critic calls guesses confirmed.** `brand_critic.py:88` and `:98` write "confirmed primary is …" and "confirmed heading font is …" whatever the status.
3. **Values that exist are replaced by constants in CSS.** Text on primary, secondary and the gradient is `#FFFFFF`; text on accent is `#0F172A`; heading weights are 800 and 700. Measured on telli:

| Pair the generator hard-codes | Ratio on telli | Needed | |
|---|---|---|---|
| `#FFFFFF` on primary `#004FE1` (dark slide) | 6.55 | 4.5 | pass |
| `#FFFFFF` on secondary `#2C72F5` (`.brand-badge`, 0.78 rem) | 4.35 | 4.5 | **fail** |
| primary on accent (`.brand-btn-primary`) | 1.93 | 4.5 | **fail** |
| accent on primary (badge and metric on a dark slide) | 1.93 | 3.0 | **fail** |
| `#0F172A` on accent `#FF480B` (pill, CTA) | 5.26 | 4.5 | pass, but `#0F172A` is not a telli colour (telli's own `#252525` gives 4.51) |

The generator's own `audit_color_accessibility()` finds the second to fourth and only writes a "suggested hex" into a report.

### 1.3 Underspecified contract fields

| Field | What is undefined | v2 decision |
|---|---|---|
| `scale.*` | unit (the README example says rem, onboarding writes px or pt, the model's docstring says "rem and pt") and what artefact the size is for | flat values are **px** (or rem), sizes for screen documents. pt is converted at 96 dpi and kept in `$extensions.original`. Slides get their own `slide_scale` and `component.slide.*` |
| `style_archetype` | free string | enum of 6: `minimal-technical`, `corporate-modern`, `bold-editorial`, `warm-human`, `playful`, `luxury-classic`; each maps to a radius default (§3) |
| `density` | "compact / balanced / spacious **or any string**" | enum of those 3. Until something reads it, it only drives the slide padding default |
| `border_radius` | any string | one px length (`^\d+(\.\d+)?px$`), because the deck multiplies it in `calc()` |
| colours | format | `#RRGGBB` only. The loader raises on `rgb()`, 8-digit hex or a name, and the whole file is rejected |
| `secondary`, `text_secondary` | "the next colour" | defined roles with a derivation rule and a status |
| `heading_font` | which heading | family of levels 2–6; `display_font` and `h1_font` say what the top level uses |
| `mono_font` | must a brand have one? | no: falls back to the body family, flagged `derived` |
| `logo_light` / `logo_dark` | "light" = the logo is light, or for light backgrounds? | *for* that background (as in the generator's field description); `assets.logos[].for_background` |
| `tone_of_voice` | adjectives with no source | `voice.tone[]` with quote and evidence; the flat list is its projection |
| `updated_at`, the file as a whole | who owns it | see §1.4 |

### 1.4 Two more gaps that are not fields

- **Two writers, no merge.** Onboarding rewrites the whole file from its session (`writeMasterBrandFile`). The generator rewrites the whole file from its Pydantic dump (`patch_brand` → `save_brand`). If `MASTER_BRAND_PATH` points at the generator's `data/master_brand.json`, each wipes the other's changes: an onboarding answer after a dashboard edit loses the edit and `generated_assets`.
- **The whole brand file goes into three prompts.** `slide_designer.py:242`, `:303` and `brand_critic.py:141` send `brand.model_dump_json(indent=2)`. Measured: 9,891 characters for telli v1, **124,627 for the v2 example**. Extra keys are kept by the model (`extra="allow"`), so v2 must come with a change at those three call sites (§6).
- **The generator's own "W3C tokens" export is not DTCG 2025.10.** `kit_builder.generate_w3c_design_tokens()` writes colours as hex strings, sizes as `"3.0rem"` strings and uses `$type: "string"`. In 2025.10 a colour is an object, a dimension is `{value, unit}`, and `string` is not a type. With v2 that export is `brand.tokens` written to a file.
- **A naming trap.** In `brand-file.json`, token status `derived` means "prefilled from the evidence, nobody confirmed it" (BUILD_PLAN §5). In v2 `derived` means "computed from other tokens by a rule". `master-brand.ts` already maps the first meaning to `declared`/`measured`; v2 keeps that mapping.

---

## 2. Proposed schema: `master_brand.json` v2

### 2.1 Shape

```
schema_version: "2.0"                                   REQUIRED
brand_id, source_url, updated_at                        REQUIRED  v1, unchanged
identity { name, tagline, mission, target_audience, tone_of_voice[], keywords[] }      REQUIRED  v1, unchanged (text stays null when unknown)
visuals {                                               REQUIRED  v1 keys, now never null; flat extras added
  colors      { primary … text_secondary  + on_primary, on_secondary, on_accent, surface_container,
                outline, outline_variant, success, warning, error, chart[6] }
  typography  { heading_font, body_font, mono_font, scale{h1,h2,body}
                + display_font, h1_font, stacks{}, weights{}, line_heights{}, font_css_url, slide_scale{} }
  assets      { logo_light, logo_dark, favicon, hero_images[], generated_assets[] }      (logos stay null: never derived)
  layout_preferences { border_radius, style_archetype, density }
}
learned_preferences { presentation_rules[], visual_edit_rules[] }                       REQUIRED  v1, unchanged
onboarding { … }                                        optional  v1 extension, unchanged; field_status gains "derived" / "defaulted"
tokens {                                                REQUIRED  DTCG 2025.10, default modes (light, screen)
  color.brand.*        tier 1  measured palette, the brand's names
  color.ramp.*         tier 1  derived tonal ramps (50…950) for primary, accent, neutral
  font.weight.*  type.*  space.*  radius.*              tier 1
  color.role.*  color.chart.*  font.family.*            tier 2  semantic
  component.{slide,document,table,button,card,chart}.*  tier 3
}
modes { theme{default, contexts{light, dark}}, medium{default, contexts{screen, print}} }   optional
fonts[]            optional  per family: class, weights, source, licence, substitute, stack
assets{}           optional  logos[] with variant, background, clear space, min size; imagery
style{}            optional  provenance for archetype and density
voice{}            optional  tone[] with quotes, audience, keywords, boilerplate, legal lines, banned terms
rules[]            optional  machine-checkable do/don't
derivation_rules{} optional  rule id → one sentence
quality{}          optional  score, parts, contrast pairs, next actions (§5)
evidence_ref{}     optional  where `ev_…` ids resolve (brand-file.json)
```

**Why both a flat block and a token tree.** The flat block is what the generator and the dashboard read today, and it is small enough to put in a prompt (`identity` + `visuals` + `learned_preferences` are under 2 KB for telli). The tree is the source of truth and what DESIGN.md, CSS and PPTX are projected from. The flat block is regenerated from the tree on every write (§4a); a check asserts they agree.

**Required vs optional.** A v2 file is valid with the v1 keys, `schema_version` and a `tokens` tree that has `color.role.{primary, on-primary, background, surface, on-surface, on-surface-variant}`, `font.family.{heading, body}` and `type.body`. Everything else can come later, in any order.

### 2.2 Tokens

- **DTCG 2025.10** with two extra constraints so that a reader needs no inheritance logic: every token states its own `$type`, and every token carries `$extensions["app.markedown"]` (BUILD_PLAN §4 calls the same block `app.brandos`; pick one name — the schema uses `app.markedown`).
- **Colour** is the DTCG object: `{"colorSpace": "srgb", "components": [0, 0.3098, 0.8824], "hex": "#004FE1"}`. `hex` is always written, so nobody has to convert.
- **Dimension** is `{value, unit}` with `px` or `rem`. DTCG allows nothing else, so pt and mm are converted at 96 dpi and the original sits in `$extensions.original`.
- **Typography** has all five DTCG sub-values (the spec requires all five). `lineHeight` is a multiplier. `letterSpacing` is `0 px` and listed in `defaulted_fields` until onboarding reads it. Case (`textTransform`) is not a DTCG or DESIGN.md property: it is a rule (`heading_case`).
- **Font family** is the DTCG array, used as the fallback stack: `["ABC Diatype", "Inter", "system-ui", "sans-serif"]`. Only the first entry is the brand's.
- **Aliases** use the curly-brace form and point at whole tokens: `"{color.brand.hero-blue}"`. A role and the primitive behind it carry **separate provenance**: Medium blue is `declared`; that it is the *secondary* is `derived` with `role_assumed: true`.

Tier 3 for telli, shortened:

```jsonc
"component": {
  "slide": {
    "title":   { "type":  { "$type": "typography", "$value": { "fontFamily": "{font.family.display}", "fontSize": {"value": 69, "unit": "px"}, "fontWeight": 400, "lineHeight": 1.058, "letterSpacing": {"value": 0, "unit": "px"} },
                            "$extensions": { "app.markedown": { "status": "derived", "rule": "slide.scale.v1", "from": ["type.h1"], "params": {"k": 1.3333}, "original": {"value": 51.75, "unit": "pt"} } } },
                 "color": { "$type": "color", "$value": "{color.role.on-surface}", … } },
    "heading": …, "body": …, "caption": …, "background": …, "padding-x": …, "canvas-width": …
  },
  "document": { "h1": "{type.h3}", "h2": "{type.h4}", "h3": "{type.h5}", "body": "{type.body}", "caption": "{type.body-sm}", "page-margin": 75.59 px (20 mm) },
  "table":    { "header": { "background": "{color.role.surface-container}", "color": …, "type": "{type.eyebrow}" }, "cell": …, "border": … },
  "button":   { "background": "{color.role.primary}", "color": "{color.role.on-primary}", "type": "{type.h6}", "radius": "{radius.md}", … },
  "card":     { "background": "{color.role.surface}", "radius": "{radius.md}", "padding": "{space.6}", "border": … },
  "chart":    { "series": { "1"…"6": "{color.chart.N}" }, "axis": "{color.role.outline}", "grid": …, "label": "{type.eyebrow}" }
}
```

### 2.3 Provenance on every token

```jsonc
"$extensions": { "app.markedown": {
  "status": "confirmed | declared | measured | derived | defaulted",   // required
  "confidence": 0.9998,          // evidence share, or Bayes posterior after an answer; omitted on derived tokens
  "evidence": ["ev_016", …],     // ids in brand-file.json (first 5)
  "sources": 4,                  // independent sources
  "name": "Hero blue",           // the brand's own name
  "rule": "on-color.contrast.v1",// required when derived or defaulted; key of derivation_rules
  "from": ["color.role.primary"],// what the rule read
  "role_assumed": true,          // the value is a fact, the role is a guess
  "needs_confirmation": true,    // should become an A/B question
  "flexible": true, "alternatives": […],
  "confirmed_by": "…", "confirmed_at": "…",
  "original": {"value": 12, "unit": "pt"},
  "print": {"cmyk": [100, 72, 0, 0], "spot": "PANTONE 2728 C", "status": "declared"},   // only from a source that states them
  "contrast": {"against": "color.role.secondary", "wcag": 4.35, "apca_lc": -75.0, "passes_4_5": false, "passes_3": true},
  "defaulted_fields": ["letterSpacing"], "note": "…"
}}
```

| v1 `field_status` / brand-file status | v2 status | Extra |
|---|---|---|
| `confirmed` | `confirmed` | `confirmed_by`, `confirmed_at` |
| `flexible` | `confirmed` | `flexible: true`, `alternatives` |
| `declared`; token `derived` with `declared: true` | `declared` | |
| `measured`; token `derived` with `declared: false` | `measured` | |
| `website_headline` | `measured` | `rule: tagline.website-headline.v1` |
| `palette_order` | `derived` | `role_assumed: true`, `needs_confirmation: true` |
| `open_question` (token `question` / `conflict`) | the leader's own status | `needs_confirmation: true`, `alternatives` |
| `not_found` | the token is absent, or `defaulted` when a fallback is needed to render | text fields use `status: "not_found"`, `value: null` |

How a consumer should use it: **`confirmed`/`declared`/`measured` are brand facts; `derived` is safe to render and must not be presented as the brand's choice; `defaulted` renders but should be shown to the user as "ours, not yours".**

### 2.4 Modes

`tokens` is the default (light, screen). `modes.<name>.contexts.<context>` holds only the tokens that differ. The shape is one step from a DTCG Resolver Module document: wrap each context in an array and add `resolutionOrder`.

| Mode | Context | telli |
|---|---|---|
| `theme` | `light` (default) | `{}` |
| | `dark` | background ← `{color.role.primary}`, on-surface ← `{color.role.on-primary}`, muted ← `blue.200` (4.63:1), surface ← `blue.800`. All `derived` (`theme.dark.primary-surface.v1`): this is the generator's existing dark slide, written down. No dark evidence exists for telli |
| `medium` | `screen` (default) | `{}` |
| | `print` | document sizes with pt originals (body 16 px = 12 pt). CMYK and spot values go in `$extensions.print` of the colour, and only when a source states them. DTCG has 14 colour spaces and none is CMYK. telli: none found |

The print context for telli carries one open decision: the Brand Hub declares 16 px body (12 pt), both PDFs are set at 11 pt. The 11 pt is stored as an `alternatives` entry with its 11 evidence rows and `needs_confirmation`.

### 2.5 Fonts, assets, voice, rules

**`fonts[]`** — what a renderer needs that DTCG has no type for:

```jsonc
{ "family": "Tiempos Text", "roles": ["display"], "status": "declared",
  "class": "serif", "class_status": "defaulted",
  "weights": [400],                                   // "The headline and pull quotes, regular weight only" (ev_065)
  "source": {"kind": "unknown", "url": null},         // google | file | url | system | unknown
  "licence": "unknown",                               // unknown | open | licensed | not-licensed | system
  "substitute": { "family": "Source Serif 4", "status": "defaulted", "rule": "font.substitute.by-class.v1", "needs_confirmation": true,
                  "source": {"kind": "google", "family": "Source Serif 4", "url": "https://fonts.googleapis.com/css2?family=Source+Serif+4:wght@400&display=swap"} },
  "stack": ["Tiempos Text", "Source Serif 4", "serif"] }
```

Rule for a renderer: load `source` if `licence` is `open`, `licensed` or `system`; otherwise load `substitute` and keep the brand family first in the stack (a machine that has the font installed still shows it).

**`assets`** — `logos[]` with `variant` (lockup, wordmark, mark, mono), `for_background` (light, dark, any), `format`, `url`, `sha256`, `clear_space {unit, multiple}`, `min_size {px, mm}`, `allowed_backgrounds[]` (token paths), `approved`, `license_verified`; `favicon`; `imagery {kind[], descriptors[], subjects[], treatment, avoid[]}`. Field names follow BUILD_PLAN §4 `Asset`. telli: all empty — onboarding extracts none of it yet.

**`voice`** — `tone[] {adjective, rules_out, quote, source_name, evidence[], status}`, `audience`, `reference_sentence`, `keywords[]`, `boilerplate {tagline, mission, vision, about}`, `legal_lines[] {kind, value, scope}`, `banned_terms[]`, `locale`. Every text value is `{value, status, quote?, source_name?, rule?}`. telli has a tagline (`measured`, the website headline), mission and vision (`declared`, verbatim), `about` (`derived`: the only model-written text, flagged), and nothing else. `locale` is `defaulted`: `profile.ts` hard-codes `en-GB`.

**`rules[]`** — the onboarding `Rule` type plus its exemplars, with the check made explicit:

```jsonc
{ "id": "color-text-value",
  "statement": "Use #252525 for the text colour (Off black); avoid #000000.",
  "rationale": "The owner chose it in onboarding. …",
  "scope": {"doc_types": ["*"], "medium": ["*"]},
  "severity": "blocking",
  "check": { "kind": "exact", "type": "color_equals", "catalogue": "C1",
             "params": {"token": "color.role.on-surface", "expected": "#252525", "banned": ["#000000"], "tolerance_de00": 2} },
  "status": "confirmed", "source": "onboarding", "version": 1, "confidence": 0.8,
  "exemplars": { "good": [{"content": "#252525: “There’s a certain type of service you never forget.”", "why": "Chosen by the owner in onboarding."}],
                 "bad":  [{"content": "#000000: “1.2. Software and professional services”", "why": "Rejected by the owner in onboarding."}] } }
```

| `check.type` | params | BUILD_PLAN §8 |
|---|---|---|
| `color_equals` | token, expected, banned[], tolerance_de00 | C1 |
| `palette_only` | tokens[], tolerance_de00 | C1 |
| `color_role_forbidden` | token, as (`text` \| `fill`) | C17 |
| `contrast_min` | foreground, background, min | C3 |
| `font_family` | token, expected, banned[] | C6a |
| `font_weight_in` | token, allowed[] | — |
| `font_size_min` | role, min_px | C6c |
| `logo` | asset_id, min_px, clear_space | C7 |
| `banned_terms` | terms[] | C8 |
| `required_strings` | strings[] | C14 |
| `heading_case` | case | C16 |
| `sentence_length_max` | words | C18 |
| `max_items`, `max_words`, `theme_required` | selector, max / slide, theme | the generator's hard-coded critic rules (≤ 4 bullets, ≤ 12-word headline, dark cover) |
| `judge_prompt` | prompt | §9 |

A checker enforces a rule when `status = confirmed`, or when `source` is `computed` or `law`. The telli example has 5 rules: the 2 confirmed ones from onboarding, 1 candidate read from the guide ("Tiempos Text in regular weight only"), and 2 computed contrast rules. The generator's own constants (≤ 4 bullets, dark cover slide) should be written as rules with `source: generator_default` so the dashboard can show and change them; they are not in the telli example because they are not telli's.

### 2.6 Checks the JSON Schema cannot express

Run by `validate.py` in the scratch folder; onboarding should run the same on every write.

1. Every alias resolves, in the base tree and in each mode context, without a cycle, to a token of the same `$type`.
2. `modes.*.default` is a key of `contexts`.
3. Every `rule` id used in a provenance block is a key of `derivation_rules`; every `from` path exists.
4. The flat block equals the projection of the tree (the 7 colours, 3 fonts, 3 sizes).
5. `fonts[].stack` equals `tokens.font.family.<role>.$value`.
6. Evidence ids exist in the brand file.

---

## 3. Derivation layer

Every derivation is deterministic, has a rule id, writes `status: derived` (or `defaulted` when it reads no brand evidence), records `from`, and is overridden by any `confirmed`, `declared` or `measured` value for the same token. No model is involved. Numbers in the last column are the telli results from `derive_reference.py`.

### 3.1 Safe: compute and move on

| Rule id | What | Algorithm | telli |
|---|---|---|---|
| `on-color.contrast.v1` | text colour on each fill (`on-primary`, `on-secondary`, `on-accent`, …) | candidates = the brand's surface, background and text colours, then `#FFFFFF`, `#000000`, **minus every rejected value**; take the highest WCAG 2.x ratio, unrounded. Under 4.5:1 → flag `passes_4_5: false`, large text only. Never change the fill | white on Hero blue 6.55; Off black on Orange 4.51; white on Medium blue **4.35** (flagged). Black would give 4.83 but the owner rejected `#000000` |
| `ramp.oklch.v1` | tonal ramp 50…950 from a brand colour | keep OKLCH hue; fixed lightness ladder (0.975, 0.94, 0.885, 0.82, 0.74, 0.66, 0.58, 0.50, 0.42, 0.34, 0.26); chroma = min(seed chroma, sRGB gamut limit) by bisection; the step nearest the seed's lightness **is the seed** (an alias) | Hero blue (L 0.494, C 0.231, h 262) anchors step 700: `#F2F7FF … #004FE1 … #001B5E`. Orange anchors 500 |
| `neutral.tint.v1` | neutral ramp | same ladder; hue and chroma of the brand's own background neutral if its chroma ≥ 0.003, else the primary hue at chroma 0.008 | from Offwhite (C 0.0069, h 89): warm greys `#F9F7F2 … #252420` |
| `role.muted.contrast.v1` | muted text (`text_secondary`) | lightest neutral step with ≥ 4.5:1 on background, surface and surface-container | step 700 `#65635F`: 5.75 / 5.99 (the generator's default was `#475569`) |
| `role.outline.contrast.v1` | visible border | lightest neutral step with ≥ 3:1 on background and surface | step 600 `#7C7A76`, 4.11 |
| `font.mono.fallback-body.v1` | mono family | none found → alias of the body family | ABC Diatype instead of JetBrains Mono |
| `print.px-to-pt.v1` | units | pt = px × 0.75 at 96 dpi; `$value` stays px, pt in `original` | 16 px ↔ 12 pt |
| `type.ratio-fit.v1` | a missing type level | step = (largest / smallest)^(1/(n−1)) over the known ladder; snap to 1.125, 1.2, 1.25, 1.333, 1.414, 1.5 or 1.618; multiply from body; round to 0.5 px | ladder 16…52 px, step 1.183 → 1.2; `body-sm` = 13.5 px. All other levels are declared |
| (line height) | multiplier | declared or measured line distance ÷ font size | 55/52 = 1.058 |
| (computed rules) | contrast rules | each on-colour pair becomes a `contrast_min` rule, `source: computed` | 2 rules |

WCAG 2.x is the gate because the lint (`contrast-ratio`) and our checker (C3) use it. **APCA** Lc is stored next to it as information only: it is not a WCAG 2 criterion, and it disagrees in useful ways — white on Medium blue is Lc −75, which is APCA's usual level for body text, while WCAG 2 says 4.35 and fails it.

Why OKLCH and not HCT: both give even lightness steps; OKLCH is in CSS Color 4, the code is 40 lines, and `color.ts` already has `hexToOklch`. HCT (Material) would give the same structure with tone 0–100; if the team wants Material 3 names end to end, swap the ladder, not the schema.

### 3.2 Derive, but ask (`needs_confirmation: true`)

These produce a renderable value now and an A/B card later. Each is a guess about intent, not arithmetic.

| Rule id | What | Rule | telli | The question |
|---|---|---|---|---|
| `role.secondary.palette-order.v1` | secondary | a colour named secondary; else the declared chromatic colour after the primary | Medium blue `#2C72F5` | "Second brand colour: Medium blue or Purple?" (two slides, one value swapped) |
| `role.container.next-neutral.v1` | tinted panel | the declared light neutral that is neither background nor surface | Tan `#F1EFE9` | usually no question |
| `role.status.hue-match.v1` | success | a declared colour not bound to another role with hue 130–160° | Green `#50BE49` | "Is Green your 'positive' colour?" |
| `role.status.default.v1` | error, warning | no evidence → fixed OKLCH (0.55, 0.20, 27°) and (0.75, 0.15, 75°). `defaulted`: not a brand colour | `#CC2827`, `#E49E22` | "Do you have colours for error and warning?" |
| `chart.categorical.v1` | 6 chart series | primary, accent, then declared colours (chroma ≥ 0.05) that reach 3:1 on the chart surface, farthest-first in OKLab; fill with colours darkened along their own hue until 3:1; stop if the next is closer than 0.08 | Hero blue, Orange, Dark green, Medium blue, Green darkened to `#37A731`, lavender `#A18AB4` | "Chart colour order" |
| `slide.scale.v1` | slide sizes | screen size × k, k = max(1, 24 px ÷ body-large); canvas 1280 × 720 | k = 1.333: title 69, heading 48, body 24, caption 16 px (= 51.75 / 36 / 18 / 12 pt in PPTX) | sample slide A/B |
| `document.heading-shift.v1` | A4 heading levels | reuse the declared scale two levels down | h1 32, h2 26, h3 20, body 16 px | print body: declared 12 pt vs measured 11 pt |
| `font.substitute.by-class.v1` | loadable font | source and licence unknown → static table by class | Inter, Source Serif 4 | "Upload the font files, or is this substitute acceptable?" |
| `radius.archetype-default.v1` | radius scale | by archetype: minimal-technical 8, corporate-modern 4, bold-editorial 0, warm-human 12, playful 16, luxury-classic 2 px; sm = ½, lg = 2× | 8 px, `defaulted` | "Sharp or rounded?" |
| `layout.sector-default.v1` | archetype, density | sector table (ONBOARDING_RULES D10 allows sector defaults only where there is no evidence, and never for colours or fonts) | minimal-technical, balanced, `defaulted` | two sample slides |
| `space.base4.v1` | spacing | 4 px base: 4, 8, 12, 16, 24, 32, 48, 64 | `defaulted` | none; measure gaps later (B3.4) |

### 3.3 Never derived

Logos, favicon, images. Tone of voice, audience, keywords, mission, tagline (other than the website-headline rule that exists today). CMYK and Pantone values (no conversion from sRGB: a converted value is not the brand's print colour). Font licence. These stay `null` / `not_found` and appear in `quality.next_actions`.

The generator's three text backfills (audience and keywords from the sector, tagline from the summary) are the opposite of this rule and should go (§6).

---

## 4. Projections

### 4a. v2 tokens → the flat v1 contract

| Flat key | From | If the token is missing |
|---|---|---|
| `colors.primary` | `color.role.primary` → hex | cannot happen (required) |
| `colors.secondary` | `color.role.secondary` | `color.role.primary` |
| `colors.accent` | `color.role.accent` | `color.role.secondary` |
| `colors.background`, `surface` | `color.role.background`, `.surface` | required |
| `colors.text_primary` | `color.role.on-surface` | required |
| `colors.text_secondary` | `color.role.on-surface-variant` | required |
| `colors.on_primary` … `chart[]` (extras) | `color.role.on-*`, `.surface-container`, `.outline*`, `.success/.warning/.error`, `color.chart.1…6` | omit |
| `typography.heading_font`, `body_font`, `mono_font` | first entry of `font.family.{heading, body, mono}` | mono → body |
| `typography.scale.h1`, `h2`, `body` | `fontSize` of `type.h1`, `type.h2`, `type.body`, as `"<n>px"` | derive by `type.ratio-fit.v1` |
| `typography.display_font`, `h1_font`, `weights`, `line_heights`, `stacks`, `slide_scale`, `font_css_url` (extras) | `font.family.display`, `type.*`, `component.slide.*.type`, `fonts[]` | omit |
| `assets.logo_light` / `logo_dark` | first approved `assets.logos[]` with `for_background` light / dark (or any) | `null` |
| `assets.favicon`, `hero_images`, `generated_assets` | `assets.*[].url` | `null` / `[]` |
| `layout_preferences.border_radius` | `radius.md` as `"<n>px"` | |
| `layout_preferences.style_archetype`, `density` | `style.archetype.value`, `style.density.value` | |
| `identity.tagline`, `mission`, `target_audience` | `voice.boilerplate.tagline`, `.mission`, `voice.audience` → `value` | `null` |
| `identity.tone_of_voice`, `keywords` | `voice.tone[].adjective`, `voice.keywords[].value` | `[]` |
| `learned_preferences.presentation_rules` | `statement` of rules with `status: confirmed` | `[]` |
| `onboarding.field_status` | status of the token behind each flat key | |
| `onboarding.avoid` | `banned` of confirmed `color_equals` / `font_family` rules | |

**Lossy:** 10 of 16 palette colours with the v1 keys alone (6 with the extras), 8 of 11 type levels, weights and line heights (unless the extras are read), the display family (telli's `scale.h1` is 52 px *for Tiempos Text*, the flat `heading_font` says ABC Diatype — the example's consistency check `flat_h1_font_matches_heading_font` fails on purpose to show it), modes, per-value confidence, rule checks.

### 4b. v2 → DESIGN.md (export-profile.md, 0.4.0 linter)

Export only `confirmed`, `declared`, `measured` tokens, plus on-colours (they are computed, like the contrast rules). `derived` role guesses and everything `defaulted` go to **Known Gaps**, not into the YAML (gate F11: nothing invented).

| v2 | DESIGN.md | Note |
|---|---|---|
| `color.role.primary`, `on-primary` | `colors.primary`, `on-primary` | `missing-primary` |
| `color.role.secondary`, `on-secondary` | `secondary`, `on-secondary` | only if confirmed; on-colour only if ≥ 4.5 |
| `color.role.accent`, `on-accent` | `tertiary`, `on-tertiary` | Material 3 name, exempt from the orphan rule |
| `color.role.background`, `surface`, `surface-container` | same names | |
| `color.role.on-surface` | `on-surface` and `on-background` | |
| `color.role.on-surface-variant`, `outline`, `outline-variant` | same names | derived from contrast: export, and say so in prose |
| `color.role.error` | `error` | only if not `defaulted` |
| `color.brand.*` not bound to a role | custom names (`purple`, `dark-green`) | **export no `components` block**, or the orphan rule fires for each |
| `modes.theme.contexts.dark.color.role.*` | `colors.dark.*` group | groups are allowed and flattened |
| `type.h1` | `typography.display-lg` | 7 properties only; `fontFamily` is the first stack entry |
| `type.h2`, `h3`, `h4` | `headline-lg`, `headline-md`, `headline-sm` | |
| `type.body-lg`, `body`, `body-sm` | `body-lg`, `body-md`, `body-sm` | |
| `type.eyebrow` | `label-sm` | case goes to prose |
| `radius.*` | `rounded.{none, sm, DEFAULT, lg, full}` | if `defaulted`: leave out and list `rounded` under `omitted` |
| `space.*`, `component.document.page-margin` | `spacing.{xs…xl, page-margin}` | same |
| `component.button`, `card` | `components.button-primary`, `card` | only the 8 sub-tokens, only pairs ≥ 4.5, never a border |
| `rules[]` blocking + bad exemplars | `## Do's and Don'ts` | |
| `voice.*` | `## Voice & Content Strategy` | prose |
| `quality.next_actions`, defaulted tokens | `## Known Gaps` | |
| `onboarding.rule_set_version` | `brandos-rule-set` | never `version` |
| all `$extensions` | `provenance.json` next to the file | gate F13 |

telli front matter this mapping gives (unlinted):

```yaml
---
version: alpha
name: telli
description: Every customer call, handled by AI.
brandos-rule-set: "v2"
brandos-scope: "brand"
omitted: [spacing, rounded]
colors:
  primary: "#004FE1"            # Hero blue, declared
  on-primary: "#FFFFFF"         # 6.55:1, computed
  tertiary: "#FF480B"           # Orange, declared
  on-tertiary: "#252525"        # 4.51:1, computed
  background: "#FCFAF5"         # Offwhite
  surface: "#FFFFFF"            # White
  on-surface: "#252525"         # Off black, confirmed
  on-background: "#252525"
  on-surface-variant: "#65635F" # 5.75:1, computed
  outline: "#7C7A76"
  medium-blue: "#2C72F5"        # custom names: no components block in this file
  light-blue: "#CFE1FF"
  purple: "#C78CF5"
  dark-green: "#304F2E"
  green: "#50BE49"
  tan: "#F1EFE9"
typography:
  display-lg:  {fontFamily: "Tiempos Text", fontSize: 52px, fontWeight: 400, lineHeight: 1.058}
  headline-lg: {fontFamily: "ABC Diatype", fontSize: 36px, fontWeight: 400, lineHeight: 1.111}
  headline-md: {fontFamily: "ABC Diatype", fontSize: 32px, fontWeight: 400, lineHeight: 1.094}
  headline-sm: {fontFamily: "ABC Diatype", fontSize: 26px, fontWeight: 500, lineHeight: 1.192}
  body-lg:     {fontFamily: "ABC Diatype", fontSize: 18px, fontWeight: 400, lineHeight: 1.389}
  body-md:     {fontFamily: "ABC Diatype", fontSize: 16px, fontWeight: 400, lineHeight: 1.375}
  label-sm:    {fontFamily: "ABC Diatype", fontSize: 12px, fontWeight: 500, lineHeight: 1.417}
---
```

Medium blue is exported under its own name, not as `secondary`: its role is unconfirmed, and "no normal-size text on Medium blue" becomes a Don't.

**Lossy:** pt, mm, CMYK and spot (prose only), the fallback stack and font source (prose), case and italics (prose), borders on components, every status and confidence (side file), scoped rules (one file per scope).

### 4c. v2 → CSS custom properties (the HTML deck)

The 14 existing names keep their meaning. New names are additive.

| CSS variable | From | Today in `html_deck.py` |
|---|---|---|
| `--brand-primary`, `-secondary`, `-accent`, `-background`, `-surface`, `-text-primary`, `-text-secondary` | the 7 roles | same |
| `--brand-on-primary`, `--brand-on-secondary`, `--brand-on-accent` | `color.role.on-*` | hard-coded `#FFFFFF` (lines 334, 338, 287) and `#0F172A` (391, 539) |
| `--brand-surface-container`, `--brand-outline`, `--brand-outline-variant` | roles | `rgba()` constants |
| `--brand-success`, `-warning`, `-error`, `--brand-chart-1` … `-6` | roles, chart | none |
| `--brand-font-heading`, `-body`, `-mono` | `visuals.typography.stacks.*` (full stack) | `'X', system-ui, sans-serif` built in `brand.py` |
| `--brand-font-display` | `stacks.display`, else the heading stack | none; `h1.hero-headline` uses the heading font |
| `--brand-scale-h1`, `-h2`, `-body` | flat scale | same |
| `--brand-slide-title`, `-heading`, `-body`, `-caption` | `slide_scale` | none |
| `--brand-weight-h1`, `-h2`, `-body`; `--brand-leading-h1`, `-h2`, `-body` | `weights`, `line_heights` | 800 / 700, 1.12 / 1.18 (lines 368–377) |
| `--brand-border-radius`; `--brand-radius-sm`, `-lg` | `radius.*` | first one only |
| stylesheet `<link>` | `font_css_url` | `fonts.googleapis.com/css2?family=<brand name>:wght@600;700;800…` (lines 203–208), HTTP 400 for telli |
| dark slides | re-declare the role variables inside `.theme-dark { … }` from `modes.theme.contexts.dark` | separate hard-coded rules |

Generic rule for anything else: `--brand-` + the token path with dots as hyphens (`--brand-color-ramp-blue-200`).

**Lossy:** provenance, rules, anything that is not a CSS value (logo rules, voice).

### 4d. v2 → PPTX theme

A theme has 12 colour slots and 2 font slots.

| Slot | From | telli |
|---|---|---|
| `dk1` (text) | `color.role.on-surface` | `#252525` |
| `lt1` (slide background) | `color.role.background` | `#FCFAF5` |
| `dk2` (dark background) | `color.role.primary` (white text passes: 6.55) | `#004FE1` |
| `lt2` (tinted panel) | `color.role.surface-container` | `#F1EFE9` |
| `accent1` … `accent6` | `color.chart.1` … `6` — Office charts take their series colours from these slots in order | `#004FE1`, `#FF480B`, `#304F2E`, `#2C72F5`, `#37A731`, `#A18AB4` |
| `hlink` | `color.role.primary` | `#004FE1` |
| `folHlink` | primary ramp step 900 | `#002C88` |
| major font (latin) | heading family, **or its substitute when the brand font is not `system`/`licensed`** | Inter (flag it in the notes) |
| minor font (latin) | body family, same rule | Inter |
| sizes on the slide master | `component.slide.*.type` × 0.75 → pt | title 51.75 (set 52), heading 36, body 18, caption 12 pt |

**Lossy:** only 12 colours and 2 families — the display face (Tiempos Text for titles) must be set on the title placeholder of the master, not in the theme; white `surface` has no slot and must be set per shape; no line height, weight or letter spacing in the theme; fonts are not embedded, and a missing font is replaced silently by PowerPoint — for telli possibly by Arial, which the owner rejected. That is why the theme should name the substitute until font files are licensed.

---

## 5. Quality score

"How good is this brand file" answers two questions: can a generator render from it without inventing, and how much of it did the brand actually say.

```
score = round(100 × (0.30 × coverage + 0.40 × trust + 0.15 × contrast + 0.15 × consistency))
```

| Part | Definition | telli |
|---|---|---|
| **coverage** | weighted share of the 29 slots that hold a value which is not `defaulted` and not missing | 0.617 |
| **trust** | weighted mean of the slot's status: confirmed 1.0, declared 0.9, measured 0.6, derived 0.4, defaulted 0.1, not found 0 | 0.532 |
| **contrast** | share of required pairs that pass, unrounded (text 4.5, large text / graphics / UI 3.0), in the light and dark theme | 21 of 23 = 0.913 |
| **consistency** | share of deterministic checks that pass (list below) | 7 of 8 = 0.875 |
| **score** | | **67 (C)** |
| **renderable** | hard gate, shown separately: every weight-3 slot has a brand value | true |

Grades: A ≥ 85, B ≥ 70, C ≥ 50, D below.

**Slots and weights.** Weight 3 (cannot render on brand without it): primary, text, background, body font, heading font. Weight 2: secondary, accent, surface, type scale, logo, tone, audience, fonts loadable. Weight 1: muted text, mono, radius, archetype, density, spacing, dark logo, favicon, imagery, keywords, tagline, mission, status colours, chart colours, print colours, ≥ 2 confirmed rules. The full list with telli's status per slot is in `quality.slots`.

**Consistency checks:** aliases resolve; no open questions; flat block equals the tree; type scale strictly decreasing h1…h6; no two primitives closer than ΔE00 2 unless both are declared (the script uses OKLab distance 0.02 as a stand-in; `color.ts` has `deltaE00`); no rejected value appears in any token; every font has a loadable source or a substitute; the flat `scale.h1` belongs to the flat `heading_font`. telli fails the last one.

**Contrast failures for telli:** white on Medium blue 4.35 (needs 4.5), and accent on the dark-theme background 1.93 (needs 3.0) — orange on Hero blue does not work as a badge or metric colour.

**What to supply next** = slots sorted by the points they would add if confirmed (`quality.next_actions`):

| Slot | Ask | Points |
|---|---|---|
| `voice.audience` | Who do you write for? One sentence, or point to the page that says it | +3.0 |
| `voice.tone` | Upload a tone-of-voice guide, or pick between two sample sentences | +3.0 |
| `assets.logo` | Upload the logo (SVG preferred) for light backgrounds | +3.0 |
| `fonts.loadable` | Upload the font files (or name the licence) for ABC Diatype and Tiempos Text | +2.8 |
| `print.color`, `voice.keywords`, `assets.imagery`, `assets.favicon` | … | +1.5 each |

**Also reported, not in the score:** the share of tokens by status and tier. For telli: tier-1 primitives 28 of 28 are brand facts; tier-2 roles 8 of 29; tier 3 is all derived or defaulted by construction. The raw "24 % of 150 tokens are brand facts" is true and misleading (33 ramp steps and 46 component tokens are derived by design), which is why the headline number is slot-based.

A token's `confidence` is not in the score either: `color.surface` is `declared` with confidence 0.09 and counts as 0.9. If that matters, multiply trust by confidence for `declared` and `measured` slots.

---

## 6. Migration path

### 6.1 Today, in `onboarding/src/lib/master-brand.ts` (about 2 h)

| # | Change | Time | Needs |
|---|---|---|---|
| 1 | `text_secondary` never null: neutral ramp + `role.muted.contrast.v1` | 25 min | `oklchToHex` in `color.ts` (30 lines; `hexToOklch` and `contrast` exist) |
| 2 | `mono_font` = body font; `border_radius`, `style_archetype`, `density` = `8px`, `minimal-technical`, `balanced`. Same pixels as today, but onboarding now owns them and `field_status` says `defaulted` | 10 min | — |
| 3 | Flat extras under `visuals.colors`: `on_primary`, `on_secondary`, `on_accent` (`on-color.contrast.v1`, honouring `avoid`), `surface_container` | 20 min | `contrast` |
| 4 | Flat extras under `visuals.typography`: `display_font`, `h1_font`, `weights`, `line_heights` — `declaredScale.rows` already has them and drops them | 15 min | — |
| 5 | Flat `scale.*` always px: pt × 1.3333, original in `onboarding.type_scale` | 10 min | — |
| 6 | `field_status`: write `derived` for `palette_order`, `measured` for `website_headline`, add `defaulted`; split `visuals.assets` and `visuals.layout_preferences` into per-field keys | 10 min | — |
| 7 | `tokens`, minimal: `color.brand.*` from `session.tokens` (they already have DTCG-style paths, names, evidence), `color.role.*` aliases, `font.family.*` (single-entry arrays), `type.*` from `declaredScale`. `$extensions` from the `Token` fields. No ramps, components or modes yet | 35 min | `colorValue()` helper |
| 8 | `schema_version: "2.0"`; `?view=flat` = today's `strict` plus the flat extras (for prompts) | 10 min | route |

That file passes the schema's required set. Cut if short: 7 and 8 (the flat extras alone remove most off-brand defaults).

### 6.2 Today, on the generator side (about 45 min, three small diffs)

1. **Prompts:** at `slide_designer.py:242`, `:303` and `brand_critic.py:141` dump with `exclude={"tokens", "modes", "quality", "fonts", "derivation_rules", "evidence_ref", "onboarding"}` (or send `identity` + `visuals` + `learned_preferences` only). Without this a v2 file costs about 125 k characters per call.
2. **Rendering:** in `html_deck.py` and `kit_builder.py` use `font_css_url` when present; in `to_css_variables()` add the `on_*` extras and the stacks; replace the `#FFFFFF` / `#0F172A` literals with `var(--brand-on-primary, #FFFFFF)` etc.; weights via `var(--brand-weight-h1, 800)`.
3. **Stop inventing text:** delete the audience and keyword backfill in `enrich_identity_from_onboarding`, and have the prompts say "not provided" when `tone_of_voice` is empty.

### 6.3 Dashboard

Show the status of each value from `onboarding.field_status` (5 words) as a chip, and `quality.next_actions` as the to-do list. Keep patching flat keys.

### 6.4 Later

| What | Size |
|---|---|
| Port §3 fully (ramps, chart, components, modes) and §5 (quality) from `derive_reference.py` to TypeScript | 3–4 h |
| One writer: onboarding reads the existing file before writing; a flat value that differs from the tree is taken as a human edit → the token gets that value, `status: confirmed`, `confirmed_by: "dashboard"`; `generated_assets` and `visual_edit_rules` are merged, never replaced | 1–2 h |
| Logo and favicon from the website (`<link rel="icon">`, header `<svg>`/`<img>`), sha256, `approved: false` until a human clicks | 2 h |
| Read letter spacing in `readTypeScale` (the regex already matches the line; the `-0.03em` after it is dropped) and record the source file of each statement | 30 min |
| Corner radius and button/card colours from computed styles (`webpage.ts`) → `radius.*`, `component.button` as `measured` | 2 h |
| Font class from the embedded font's metadata; licence and files from an upload step → `fonts[].source` | 2 h |
| Voice: tone, audience, banned terms as verbatim quotes (ONBOARDING_RULES C3), each a card to confirm | 3 h+ |
| CMYK / Pantone from written values (`findDeclared` regex) → `$extensions.print` | 1 h |
| DESIGN.md exporter (§4b) and `designmd lint` in CI; PPTX theme (§4d) | 2 h each |
| The A/B cards in §3.2 | per card |

---

## 7. Validation log

Scratch folder: `/tmp/claude-1000/-home-sebastian--claude-spares-spare-sz659G/80b7d027-c7d2-4b13-8902-9ff06c8cf20b/scratchpad/schema-lab/` (`uv` venv, `jsonschema` 4.26.0, `pydantic` 2; `validate.py`, `consumer_check.py`).

```
schema is a valid draft 2020-12 schema; example: 0 error(s)
semantic: 150 base tokens, 85 alias uses across 5 mode contexts, 0 problem(s)
negative tests: 15/15 mutations rejected
v1 telli file against v2 schema: ['(root)', 'visuals/colors/text_secondary', 'visuals/layout_preferences/border_radius',
  'visuals/layout_preferences/density', 'visuals/layout_preferences/style_archetype', 'visuals/typography/mono_font']
```

**Passed.** The v1 telli file fails exactly where v2 tightens the contract (missing `schema_version` and `tokens`, and the five nulls). The 15 mutations include: a null colour, 3-digit hex, `pt` in the flat scale, a token without provenance, a derived token without a rule, an unknown status, `pt` in a DTCG dimension, a hex string as a DTCG colour, typography without `letterSpacing`, a group name with a dot, a missing required role, a `not_found` text with a value, an unknown check type, `open_questions` as a list.

Generator model on the v2 example: loads; keeps `tokens`, `modes`, `fonts`, `assets`, `style`, `voice`, `rules`, `quality` on round trip; injects only the three text defaults (audience, tone, keywords); `--brand-text-secondary` is `#65635F`, `--brand-font-mono` is ABC Diatype.

To rebuild the example: `python3 research/spark/schema/derive_reference.py --report`.

**Limits of the example.** Everything in it comes from the two telli output files or from a rule in `derivation_rules`, with three exceptions that are flagged in the file itself: the font-class table and substitutes (§0), the generator's constants copied as `defaulted` component tokens (slide padding 64/48 px, 20 mm page margin from BUILD_PLAN C9), and the sector-default archetype. `voice.boilerplate.mission.source_name` is inferred from a page label, because the outputs do not record which file a statement came from.

---

## 8. Standards consulted

| Source | State on 28 Nov 2026 | What v2 takes from it |
|---|---|---|
| Design Tokens Format Module 2025.10 — https://www.designtokens.org/tr/2025.10/format/ | Final Community Group Report, 28 Oct 2025, "considered stable"; first stable version (https://www.w3.org/community/design-tokens/2025/10/28/design-tokens-specification-reaches-first-stable-version/). The editor's draft at https://www.designtokens.org/tr/drafts/format/ is dated 8 Sep 2026 and still labelled 2025.10 | `$value`, `$type`, `$description`, `$extensions` (also on groups; reverse-domain keys; tools must preserve them), `$deprecated`; types color, dimension (**px and rem only**), fontFamily (string or array), fontWeight (1–1000 or named), duration, cubicBezier, number, strokeStyle, border, transition, shadow, gradient, typography (**all five sub-values required**; lineHeight a number, letterSpacing a dimension); aliases `{a.b}` and JSON Pointer `$ref`; names without `{ } .` and not starting with `$`; `.tokens.json`, `application/design-tokens+json`. No official JSON Schema yet |
| Design Tokens Color Module 2025.10 — https://www.designtokens.org/tr/2025.10/color/ | same date | colour = `{colorSpace, components[3], alpha?, hex?}`; 14 spaces (srgb, srgb-linear, hsl, hwb, lab, lch, oklab, oklch, display-p3, a98-rgb, prophoto-rgb, rec2020, xyz-d65, xyz-d50); hex fallback is 6 digits. No CMYK, no spot colours → `$extensions.print` |
| Design Tokens Resolver Module 2025.10 — https://www.designtokens.org/tr/2025.10/resolver/ | same date | modes are not in the token file: a `.resolver.json` has `version`, `sets{sources[]}`, `modifiers{contexts{}, default}`, `resolutionOrder[]`; sources may be inline tokens. `modes` in v2 is one wrap away from `modifiers` |
| `@google/design.md` — https://www.npmjs.com/package/@google/design.md , https://github.com/google-labs-code/design.md | npm `latest` is **0.4.0** (published 27 Jul 2026, 5 versions since 21 Apr 2026). The spec on `main` is 0.4.1 according to `ONBOARDING_RULES.md` §0.2 (not re-checked here) | role-named `colors`, flat `typography` with 7 properties, `rounded`, `spacing`, `components` with 8 sub-tokens; px / em / rem only; 11 lint rules; section order |
| WCAG 2.x contrast (1.4.3, 1.4.11) | — | the gate: 4.5 text, 3.0 large text and UI |
| APCA-W3 0.0.98G | not part of WCAG 2 | stored as `apca_lc`, information only. The script's implementation returns the published check values (106.0 and −107.9 for black/white) |

---

## 9. Open points

1. **`app.markedown` or `app.brandos`** for the `$extensions` key. BUILD_PLAN says the second; the repo is called the first.
2. **Which heading face on slides.** telli declares Tiempos Text for Heading 1 and the owner said "both". v2 puts it on `component.slide.title`. Worth one A/B slide.
3. **Lightness ladder and thresholds** (chroma 0.003 / 0.05, OKLab 0.08, k = 24 px ÷ body-large) are first guesses. They are in one place each in `derive_reference.py`.
4. **The quality weights** are untested. The order of `next_actions` matters more than the number; check it against what a designer would ask for first.
5. **`font.substitute.by-class.v1` needs a real table** (and a font class per family, which onboarding does not extract). Until then it is two rows.
6. **Is `secondary` needed at all** when the brand does not name one? The generator uses it for a gradient and a badge. An honest alternative is `secondary = primary ramp step 600` (`derived`, clearly not a brand colour) instead of promoting a palette colour to a role.
