# 01 · Audit of the onboarding extraction pipeline

*Sat 28 Nov 2026 · branch `spark-research` · read-only audit of `onboarding/src/lib/*` and the shipped example outputs.*

Question: where does the path *evidence → token → `master_brand.json`* lose or distort design information, and what are the cheapest fixes?

## How to read the markers

| Marker | Meaning |
|---|---|
| **[code]** | Verified by reading the source at the given `file:line` |
| **[out]** | Verified in the shipped output (`local-examples/telli/output/*.json`, `data/examples/*.json`) |
| **[live]** | Verified against the static HTML of the public telli pages, fetched once with `curl` on 28 Nov (not rendered in a browser; the CSS was read as text) |
| **[calc]** | Computed with the repo's own `color.ts` (ΔE00, OKLCH, contrast) in a scratch script outside the repo |
| **[infer]** | My inference from the code; not run |

Nothing in the repo was changed. The pipeline itself was not executed (another agent does that).

The design principle is respected in every proposal below: code measures, models only label or quote, a human confirms. No proposal lets a model write a colour, a font name or a size.

---

## 1. Summary

The measuring core is sound: MuPDF and computed styles give exact values, ΔE00 is correct, and the declared-vs-used conflict rule produced the right three questions on telli. The losses are in three places:

1. **The collectors read too few properties.** The page script reads `font-size`, `color`, `font-weight`, `font-style`, `font-family` and `background-color`, and nothing else (`webpage.ts:236-242`, `:268`). There is no line height, letter spacing, radius, shadow, gradient, border, tag name, CSS custom property, `@font-face`, icon link or image. The PDF side keeps only the area of a page, not its size, and drops every position after aggregation.
2. **Role assignment hard-codes "light page, grey text, one hue per role".** Text must be a neutral darker than L 0.62, background a neutral lighter than L 0.9, and everything with chroma above 0.035 competes for `primary`/`accent`/`secondary` by area.
3. **The export keeps three sizes and two families** and throws away what the evidence already holds: the second typeface, weights, line heights, the palette groups, usage text, and the measured grey for secondary text.

The three most serious quality problems for a slide generator that reads `master_brand.json`:

1. **The brand's own rules never arrive; two side-effect rules do.** telli's file carries two rules, both derived from two legal PDFs ("avoid #000000", "avoid Arial"). The brand hub's stated rules (neutral-led balance, accents in small doses, the serif only for the main headline or a pull quote, headings 1–3 at weight 400, sentence case) are in the page text the pipeline stored and are not used. Worse, the site's own CSS names Arial as the fallback for the brand typeface **[live]**, so the "avoid Arial" rule bans the designated fallback.
2. **Typography is inconsistent and thin.** `heading_font` equals `body_font` (ABC Diatype), yet `scale.h1 = 52px` is the size of the *Tiempos* row. No weight, line height, letter spacing or fallback reaches the contract. Without a declared scale the fallback would have exported the 112 px "Aa" specimen as h1.
3. **Colour roles are fragile.** `secondary` is a guess from palette order (a tint of the primary; white text on it is 4.35:1 and fails AA **[calc]**). Three gradient stops became three colours named "Soft". `text_secondary` is `null` although `#858585` was measured and the site declares it as `--muted-foreground` **[live]**. Any site with slate-style text (`#0F172A`, the text colour in the team's own contract example) would get that colour classed as a brand hue, not as text **[calc]**. 15 of 18 tokens were never shown to a human.

---

## 2. Trace: evidence → token → export, with every loss point

### 2.1 PDF measurement (`measure.ts`)

| # | Where | What happens | Effect | Status |
|---|---|---|---|---|
| P1 | `measure.ts:62-64` | Page bounds are read, only `area` is stored | Page size, orientation and aspect ratio (A4 vs 16:9) are lost. Margins and grid cannot be derived later | [code] |
| P2 | `measure.ts:89`, `:143-146` | Runs are keyed by page·family·style·size·colour; fills by page·colour·thin. Bounding boxes are discarded | No position: no "cover page", "top of page", "logo zone", margins, gaps, or text-on-fill pairing (which text colour sits on which background) | [code] |
| P3 | `measure.ts:136-140` | A fill's area is the bounding box of its path; a fill over 92 % of the page is dropped | Circles, diagonals and outline shapes are over-counted. A deck with full-bleed dark slides loses its dominant colour. No evidence row is created for the page colour, so a PDF never has a `background` role (only web fills set `background`, `analyze.ts:97`) | [code] |
| P4 | `measure.ts:141`, `color.ts:18-26` | The `colorspace` argument is ignored; the colour is converted by component count | 1 component is read as grey, so a Separation (spot) tint of 1.0 becomes white. Lab and Indexed are misread. CMYK uses the naive formula while text colours come from MuPDF's own conversion, so the same ink can give two hex values for text and for shapes and then show up as a variant or a rival | [code] for the ignore; [infer] for the text/shape mismatch |
| P5 | `measure.ts:117` | Alpha below 0.1 is skipped, otherwise ignored | A 20 % tint overlay is recorded as the full colour | [code] |
| P6 | `measure.ts:115-148` | Only `fillPath` is implemented | `fillShade` (gradients), `fillImage`, `fillImageMask`, `clipPath` are not handled (strokes and images are already known). A clipped fill counts with its full box | [code] |
| P7 | `measure.ts:164`, `analyze.ts:55`, `:76` | Heading = size ≥ 1.15 × the most common size. Weight is not used | Both telli PDFs have **zero** heading rows: their headings are bold at body size. Any Word-style document (bold 11 pt or 12 pt headings over 11 pt body) gives no evidence for `font.heading` or the heading colour | [code] + [out] (ev_109–ev_194 are all `body`) |
| P8 | `measure.ts:185-201` | Font name normalisation | See 2.6 | [code] |
| P9 | `measure.ts:153` | PNG of pages 1–3 only; documents over 4 pages are labelled from page 1 (`engine.ts:191`) | A 30-page guide gets one label for all pages; authority 0.9 or 0.4 and the noise filter then apply to every page. For a 4-page file, page 4 falls back to the label of page 1 (`analyze.ts:37-39`) | [code] |

### 2.2 Web measurement (`webpage.ts`)

| # | Where | What happens | Effect | Status |
|---|---|---|---|---|
| W1 | `webpage.ts:236-243` | Per text node: size, colour, weight bucket, italic, first family | No `line-height`, `letter-spacing`, `text-transform`, numeric weight, or tag (`h1`…`h6`, `p`, `a`, `button`, `code`). The type scale cannot be read by role, and a mono font cannot be found | [code] |
| W2 | `webpage.ts:268` | Fills = `background-color` only | No gradients (`background-image`), borders, `border-radius`, `box-shadow`, SVG `fill`/`stroke`, images. The telli colour page has a whole "Gradients" section built from inline `radial-gradient(...)` **[live]**; none of it is measured as a gradient | [code] |
| W3 | whole file | CSS custom properties are never read. No `styleSheets`, `getPropertyValue`, `computedStyleMap` anywhere in `src/` (grep) | The strongest machine-readable declarations on a site are invisible. On telli.com the CSS states `--background`, `--foreground`, `--muted-foreground`, `--primary`, `--border`, `--card`, `--radius-sm/md/lg/xl/2xl`, `--radius-button`, `--font-body: Diatype, Arial, sans-serif`, `--font-accent-family: Tiempos, Georgia, serif`, `--font-mono`, plus `--brand-*` and `--product-color-*` **[live]**. BUILD_PLAN §5 gives custom properties authority 0.7; the code has no such level (`analyze.ts:27-28`) | [code] + [live] |
| W4 | `webpage.ts:89-98` | One pass, no `Emulation.setEmulatedMedia` | Only the default theme is measured. telli.com ships a `.dark` variable set, and both sites serve favicons per colour scheme **[live]**. Every token is stamped `context: "screen-light"` (`types.ts:120`), including values from the dark brand portal | [code] |
| W5 | `webpage.ts:166-182` | Colours go through a 1-pixel canvas; alpha < 128 returns `null`, alpha ≥ 128 returns the base colour without compositing | `rgba(0,0,0,.6)` text is recorded as `#000000`; `rgba(0,0,0,.4)` text is skipped completely (`:239` continues, so its characters and its line are lost too). Ancestor `opacity` is ignored. This is how many sites define secondary text | [code] |
| W6 | `webpage.ts:185-199` | First non-generic family of the declared stack; the rest is dropped | (a) The fallback stack is lost, so nobody knows that Arial is the fallback for Diatype. (b) A system stack (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto…`) yields "Segoe UI" as the brand font. (c) The value is the declared family, not the rendered one; a failed web font is not noticed | [code] |
| W7 | `webpage.ts:265-284` | Each element whose background differs from its parent adds its full box | Nested areas are double-counted. Off-screen carousel slides count. A hero over 25 % of the page becomes `background` (weight 0.4) while a small chip is `fill` (0.8) | [code] |
| W8 | `webpage.ts:23`, `:159` | One viewport (1440 px), page height up to 30,000 px as the denominator | Text on a long page has a tiny share (telli.com body text: 0.02–0.03) while a dense PDF page has 0.25–0.4. See 2.4 S1 | [code] + [out] |
| W9 | `webpage.ts:137` | `serif: false` for every web run | The serif flag is wrong for web sources (currently unused downstream) | [code] |
| W10 | `webpage.ts:105-109` | Screenshot of the top 1,800 px at half scale | The labelling model sees only the top of the page | [code] |
| W11 | no code | `<link rel="icon">`, `og:image`, header logo, same-origin nav links are not read | Favicon (telli has light and dark variants with `media`), share image and the portal's own `/logos`, `/assets`, `/patterns` pages are one query away **[live]** | [code] + [live] |

### 2.3 Declared values (`findDeclared`, page script)

| # | Where | What happens | Effect | Status |
|---|---|---|---|---|
| D1 | `webpage.ts:211-220` | `labelFor` climbs up to 6 ancestors and takes the first short line that is not a hex or a stop word | A hex with no name of its own inherits the name of its group. On the telli colour page the three hexes under the gradient group "Soft" have no names; they became `color.soft`, `color.soft-2`, `color.soft-3` | [code] + [out] + [live] |
| D2 | `webpage.ts:128-132` | `section` (the heading above) is used once for a role hint and then dropped | Palette groups (Neutrals / Primary blues / Accents / Gradients) are lost. All three blues carry the hint `primary`, all six accents `accent` (ev_034–ev_042); only the first of each gets the role | [code] + [out] |
| D3 | `measure.ts:203-211`, `:259` | Role words are tested in a fixed order and the first hit wins | "Primary text" or a token name such as `text-primary` gives the hint `primary`, not `text`. No words for link, button/CTA, border, surface, muted, error/success/warning | [code] |
| D4 | `measure.ts:255-256` | A hex is named by the text before it on the line, else the line above | A name *below* or *right of* the hex is missed in PDFs | [code] |
| D5 | `measure.ts:273-277` | A typeface is "declared" only if the family is used **in the same source** and sits next to a role word | A guide rendered in a UI font that names the brand face in text finds nothing. A plain "Typeface: X" line without "heading/body" finds nothing | [code] |
| D6 | `measure.ts:263-268` | A statement is the single next line under an exact heading (Mission, Vision, Tagline, Claim, Slogan, Purpose) | In a PDF a line is a visual line, so a three-line mission is cut after line one while the field says "word for word". Values, audience, tone of voice, do's and don'ts are not matched | [code] |
| D7 | `analyze.ts:100-102` | Statement rows are not written to evidence | `brand-file.json` has no trace of mission or vision as evidence; they exist only in the measurement file and in `master_brand.json` | [code] + [out] |
| D8 | `webpage.ts:256-262` | Only hex codes in text nodes | A swatch that shows only a name and a colour (no printed hex) gives a measured fill and no name. `title`, `aria-label`, `data-*` copy values are not read | [code] |

The colour page also prints RGB and CMYK next to every hex **[live]**. That limit is already known; the point here is that the stop list in `labelFor` already recognises those words, so parsing the following number triple is a small addition.

### 2.4 Evidence and scoring (`analyze.ts`)

| # | Where | What happens | Effect | Status |
|---|---|---|---|---|
| S1 | `analyze.ts:77`, `:86`, `:92-94`, `:153` | Salience is a share of the page area; a PDF is averaged over its pages, a web page is one page of up to 30,000 px | Sources are not comparable. On telli, two legal PDFs give Arial a score of 0.145 against 0.068 for the declared typeface seen on four web pages *after* its ×1.5 and its 0.9 authority. The declared-vs-used rule then asked the right question, but shares shown to the user ("52 % of the weighted evidence") mostly measure text density | [code] + [out] |
| S2 | `analyze.ts:91-94` | One row per page·value·role; size and style survive only inside the `detail` string ("Regular, up to 112 px") | Evidence cannot answer "which sizes and weights does this family use". The export re-reads the measurement file to rebuild sizes (`master-brand.ts:96-104`) | [code] |
| S3 | `analyze.ts:220`, `:229` | The thin-evidence rule uses `nFiles = files.length`, the number of sources in the session | README says "fewer than 3 files back the leader". After any three uploads the rule is dead, even if the leader has one source | [code] |
| S4 | `analyze.ts:158-159`, `:229` | Every URL is its own source | Three pages of one brand portal count as three independent sources. BUILD_PLAN §5: one site template counts once | [code] + [out] |
| S5 | `analyze.ts:198-223` | No "top share ≥ 0.7 from ≥ 3 sources → derived" and no "top share < 0.4 → question" | A single candidate is always `derived`. Recency is absent (stated in the README) | [code] |
| S6 | `analyze.ts:301`, `:354`, `:416` | Confidence = share inside the token's own candidate set, `|| 1` if declared | A lone colour from one PDF has confidence 1.0. `color.soft` (score 0.0018) has 1.0. A declared colour that is never used has 1.0 | [code] + [out] |
| S7 | `analyze.ts:275`, `:66` | Any two candidates within ΔE00 5 are folded; `approx` is always `false` | The plan folds 2–5 only into a *declared* value and marks the row approximate; the code also folds two undeclared values and marks nothing. On telli the Google Docs link blue `#1155CC` (ΔE00 3.45 to Hero blue **[calc]**) was folded into the primary without a mark, so the Terms PDF is listed as a source for the brand blue: false corroboration. A defaults list (S8) would have caught it | [code] + [out] |
| S8 | `analyze.ts:116-126` | Noise 0.8 for undeclared values in a guide | Works well on the dark telli portal (`#101010`, `#171717`, Inter Variable are suppressed). But the portal's own near-white UI text `#FAFAFA` is 1.0 ΔE00 from declared White **[calc]**, so it counts as brand usage. No list of office or browser defaults (`#0000EE`, `#1155CC`, `#0563C1`, `#4472C4`) | [code] + [out] |
| S9 | `analyze.ts:281`, `master-brand.ts:37` | A hue family under 5 % of the chromatic score from one file is an "accident" and is left out of the export | With a single upload every sparingly used colour is under that bar. An accent is by definition used sparingly | [code] |
| S10 | `analyze.ts:429-433` | A confirmed value is carried over by token *path* | Paths depend on rank and order. After a new source changes which family owns `color.primary` or `color.accent`, the old confirmed value is written onto a different token | [code] (see bug B1) |

### 2.5 Colour roles (`analyze.ts:241-404`)

| # | Where | Heuristic | Failure mode | Status |
|---|---|---|---|---|
| C1 | `color.ts:110-112`, `analyze.ts:242-243` | Neutral = OKLCH chroma < 0.035 | Tinted darks are "brand hues": `#0F172A` C 0.040, `#334155` 0.039, `#64748B` 0.041, `#0B1F3A` 0.058, `#1A1A2E` 0.038 **[calc]**. They can never become `color.text`; with a large text area and heading weight 1.0 they can become `color.primary`. The team contract example uses `#0F172A` as text | [code] + [calc] |
| C2 | `analyze.ts:324-325` | Text = neutral with L < 0.62, used as text | Dark themes have light text: no text token. Mid greys are cut: `#8A94A0` L 0.662, `#999999` 0.683, `#A1A1A1` 0.709 **[calc]**; `#858585` passes by 0.003 | [code] + [calc] |
| C3 | `analyze.ts:363-365` | Background = neutral with L ≥ 0.9, used as fill | Dark or coloured backgrounds can never be `background`. A PDF with white paper and one light grey panel exports the panel as the background (P3) | [code] |
| C4 | `analyze.ts:258-263` | Hue family = first family whose head is < 25° and < 40 ΔE00 away; two declared colours never share a family | First match, not nearest. With declared tints of one hue (Hero / Medium / Light blue) every undeclared blue joins the *first* family and becomes a rival of the primary, even if it is 4 ΔE00 from Medium blue. Hue is unstable at low chroma: `#2A324C` (footer text of the DPA, C 0.048) sits in the primary's score breakdown | [code] + [out] |
| C5 | `analyze.ts:286-291` | Role = hint, else slug of the name, else next free of `primary → accent → secondary` | Without a guide the second-ranked hue is called *accent* and the third *secondary*. Rank is area × role weight, so the order follows page area, not intent | [code] |
| C6 | `analyze.ts:26`, `:153` | Role weights: heading 1.0, fill 0.8, body 0.6, background 0.4, divider 0.2 | No CTA, logo, link or viewport weight (the plan has them). A button colour has a tiny area. On telli.com the brand blue covers 0.17 % of the page as fill (ev_102) and 0.07 % as text (ev_092); it is primary only because the guide says so | [code] + [out] |
| C7 | `analyze.ts:260`, `:275` | Declared colours are never rivals | Two guides that disagree on the primary never raise a question: both become tokens | [code] |
| C8 | `analyze.ts:367`, `:375`, `:397` vs `:250`, `:314` | Background matching uses 1.2 ΔE00, everything else 2 | Inconsistent merge thresholds | [code] |
| C9 | `master-brand.ts:68-69` | No `secondary` token → the first declared chromatic colour that is not primary or accent | On telli: Medium blue, a tint of the primary. Marked `palette_order`, but the consumer still gets a hex in the slot | [code] + [out] |
| C10 | `master-brand.ts:64-65` | `text_secondary` = a text candidate with ≥ 10 % share that was not a question option | A secondary colour rarely has 10 % of the text. telli: `#858585` has 0.6 %. The built-in example has `#5B6672` at 5.95 %, so its export is `null` too, although the README table lists `#5B6672` | [code] + [out] |
| C11 | `color.ts:120-127` | `contrast()` exists and is called nowhere | No `on-*` colours, no contrast check. White on the accent `#FF480B` is 3.40:1; `#252525` on it is 4.51:1 **[calc]**. A generator will not know which one to use | [code] + [calc] |

### 2.6 Font family normalisation

PDF names (`measure.ts:185-201`):

| Input | Result | Problem |
|---|---|---|
| `AAAAAA+HelveticaNeue-Bold` | Helvetica Neue / Bold | fine |
| `ABCDiatype-Regular` | "ABCDiatype" | No split between an acronym and a word. It does not match the declared "ABC Diatype" (`wholeWord` needs a word boundary), so a PDF set in the brand face would be scored as a **rival** of it. The site's font files are named exactly like this **[live]** |
| `IBMPlexSans-Medium` | "IBMPlex Sans" | same cause |
| `FrutigerLTStd-Bold` | "Frutiger LTStd" | Foundry and format suffixes (LT, Std, Pro, W01, OT, VF) are kept |
| `HelveticaNeueBold` | "Helvetica Neue Bold" as the family | A style word glued on without a hyphen stays in the family |
| `Univers57Condensed` | "Univers 57Condensed" | Split before a digit only |
| `F1`, `CIDFont+F2`, Type 3 names | used as families | No filter outside `findDeclared` (`:274` checks length ≥ 4 only there) |

All **[code]**, results derived by hand from the regexes, not run.

Web names (`webpage.ts:185-199`): framework hashes are cleaned; "Inter Variable" and "Inter" stay two families **[out]** (both appear in `font.body`). `groupExact` (`analyze.ts:437-445`) compares raw strings. The alias step (`analyze.ts:105-114`) only maps a shorter measured name onto a longer *declared* one; there is no general normalised key.

### 2.7 Type scale (`master-brand.ts:83-110`, `:220-231`)

| # | Where | What happens | Effect | Status |
|---|---|---|---|---|
| T1 | `:224` | The declared-scale regex captures font, weight, size, line height | The letter spacing printed on the same line (−0.03em … 0.1em on telli **[live]**) is dropped | [code] |
| T2 | `:85` | Only sources whose *first* label is `brand-guideline`; one fixed notation ("Family 400 · 52/55") | "H1 — 32 pt Bold" or a table is not read. The unit is the source's default (px for web, pt for PDF), whatever the text says | [code] |
| T3 | `:88-91` | Rows are matched with `^heading 1$\|^h1$`, `^heading 2$\|^h2$`, `^body$` | "Display", "Headline", "Title", "Body text", "Paragraph" give `null`, and the measured fallback is skipped because a declared scale exists | [code] |
| T4 | `:194` | `type_scale[].font` is the raw word from the line | The same file says `heading_font: "ABC Diatype"` and `type_scale[].font: "Diatype"` / `"Tiempos"` | [code] + [out] |
| T5 | `:94-106` | Measured fallback: h1 = the **largest** size of the heading family in any source; h2 is never set; body = the most common body size | A specimen glyph (112 px "Aa", ev_054) or one giant number becomes h1. px and pt are compared as bare numbers (`r.size > h1.size`). Body sizes compete by character count across units, so the answer flips between `16px` and `11pt` with the mix of sources | [code] |
| T6 | `:90`, `:106` | Three sizes in the contract | Ten declared levels on telli; weight, line height and the family per level live only in the `onboarding` extension, which `?strict=1` removes | [code] + [out] |

### 2.8 Export and flow

| # | Where | What happens | Effect | Status |
|---|---|---|---|---|
| X1 | `engine.ts:454-457`, `master-brand.ts:38-51` | "Both" sets `flexible`; the export writes the leader's value | The second declared typeface disappears from the contract. No rule is written, although the label next to it says what each face is for | [code] + [out] |
| X2 | `engine.ts:230-241` | No conflict → "nothing to ask" | Derived tokens are never confirmed. telli: 15 unconfirmed tokens, among them primary, accent, background (`gaps.unconfirmed_tokens`) | [code] + [out] |
| X3 | `master-brand.ts:38-51` | `declared` describes the value, not the role | `background: "declared"` and `surface: "declared"` on telli, although the guide only names "Offwhite" and "White"; the *role* is measured | [code] + [out] |
| X4 | `master-brand.ts:175` | `presentation_rules` = answered A/B questions only | No rule can come from a guide's own text | [code] |
| X5 | `master-brand.ts:191-193` | Palette entry = token, name, value, status | No group, no usage share, no on-colour, no contrast, no "tint of" | [code] |
| X6 | `profile.ts:42-49` | `sources` omit `kind` and `url` | `brand-file.json` alone cannot tell a web page from a PDF | [code] + [out] |
| X7 | `measure.ts:37-41`, `webpage.ts:296` | Up to 30,000 characters of page text and all PDF text are stored in the measurement | Used only for the type-scale regex. It is the raw material for voice, audience, usage rules and do's and don'ts | [code] |

---

## 3. telli: evidence vs `master_brand.json` vs the live pages

### 3.1 In the evidence, not in the tokens

| Evidence | Where it stopped |
|---|---|
| **Tiempos Text**, declared twice for headings (ev_065 with a usage label, ev_066 "Heading 1"), 43 % share | Lost at X1. Only in `font.heading.score_breakdown` and, as "Tiempos", in `onboarding.type_scale` |
| The usage labels next to the two typefaces (ev_063–ev_065): one face for headings, interface and running text; the other for the headline and pull quotes at regular weight only | Stored as `detail` strings, never turned into a rule |
| Weights: Regular and Medium on the site, a Bold heading on the story page (ev_080, ev_081, ev_095) | Only inside `detail` strings |
| `#858585` as text on telli.com at 16 px (ev_093) and in the portal (ev_051) | `text_secondary: null` (C10) |
| `#FFFFFF` text on dark and blue fills (ev_006, ev_089, ev_094) | No on-colour is derived |
| `#252525` as a large fill: 13 % of telli.com (ev_103), 10 % of the colour page (ev_015) | Exported only as the text colour; there is no dark-surface token |
| Area shares per colour on the website: off-white 1.0, white 0.16, off-black 0.13, tan 0.025, blue 0.0017 | Used for scoring, not exported. They are the measured form of the guide's balance rule |
| Sample strings that are the start of usage rules (ev_004, ev_048) | Truncated samples only |
| `#1155CC` in the Terms PDF (ev_110, ev_114) | Folded into Hero blue as a variant (S7) |

### 3.2 On the live pages, never collected

All **[live]**; paraphrased, the pages are not copied here.

| On the page | Pipeline result |
|---|---|
| Colour groups with one line of guidance each: neutrals are the foundation, the blues are for emphasis, accents are for small doses; a balance note that the palette is "Led by neutrals" | Groups dropped (D2); guidance not read (X7) |
| A gradient system: radial blooms of one approved hue over off-white, in a saturated set and a soft set | Three soft stops minted as colours named "Soft" (D1); the fourth soft stop equals Light blue and was deduplicated; no gradient token |
| RGB for all colours and CMYK for neutrals and blues | Not parsed (known limit) |
| Per typeface: the foundry and the available weights (one face in 400/500/700 with italics, the other in 400 with italic only) | Not parsed; no licence or weight information |
| Ten scale rows with letter spacing and a usage note for some rows; the scale is labelled as desktop sizes | Size and line height parsed; spacing and notes dropped (T1) |
| Six typography rules: one serif per composition and never for body copy; headings 1–3 at 400, weight from heading 4 down; tracking tightens with size; no synthesised bold; sentence case except the eyebrow; the product UI uses a different typeface on purpose | None captured. The last rule explains the stray "Inter" on telli.com (ev_098), which the pipeline lists as an unexplained body-font candidate |
| Portal navigation: Story, Logos, Colors, Typography, Assets, Patterns | The example set reads three of them. Logos, Assets and Patterns are not in `example.json`, and the pipeline does not suggest them |
| Favicons in light and dark variants; a share image | `assets.*` all `null` |
| telli.com CSS: semantic variables (`--background`, `--foreground`, `--muted-foreground`, `--border`, `--card`, `--primary`, `--ring`), a radius scale (0.25 / 0.375 / 0.5 / 0.75 / 1 rem and 2.5 rem for buttons), font stacks with fallbacks, a mono stack, `@font-face` rules for three weights with italics, a `.dark` variable set | Nothing read (W3, W4, W6). `border_radius: null`, `mono_font: null`, `text_secondary: null` |

Two details from that CSS matter for the output:

- `--muted-foreground` resolves to a grey of L 61.6 %, which is the measured `#858585`. The value for `text_secondary` was declared in CSS and measured in use, and the export still says `not_found`.
- On the website `--primary` points to the brand black, and the blue is the focus ring. The guide calls the blues "primary". The pipeline is right to follow the guide, but the contract has no way to say "primary by name, used on under 1 % of the area", and a generator that fills title slides with `colors.primary` will produce a look the brand does not use.

### 3.3 Wrong or suspicious in the output

| Output | Why it is suspicious |
|---|---|
| `heading_font: "ABC Diatype"`, `body_font: "ABC Diatype"`, `scale.h1: "52px"` | The 52 px row is declared for Tiempos. Family and size of h1 contradict each other (X1, T6) |
| `secondary: "#2C72F5"` (`palette_order`) | A tint of the primary. White on it is 4.35:1 **[calc]**. The brand names no secondary |
| `color.soft`, `color.soft-2`, `color.soft-3`, each with confidence 1 | Gradient stops, not palette colours; "Soft" is a group name (D1). Score 0.0018 each |
| `text_secondary: null` | `#858585` is measured and declared in CSS (3.2) |
| `presentation_rules`: avoid `#000000`; avoid Arial | Both come from two legal PDFs. Arial is the declared fallback in the site's `--font-body` stack **[live]**; the rule is `blocking` with `banned: ["Arial"]` |
| `color.primary` sources include the Terms PDF | Through the folded link blue (S7) |
| `field_status`: background and surface `declared` | The values are named; the roles are measured (X3) |
| `color.surface` confidence 0.09, `color.tan` with an empty score breakdown and confidence 1 | Confidence is not comparable between tokens (S6) |
| `scale.*` in px | The contract example uses rem (noted in the README). The scale is the *desktop web* scale; a slide needs its own mapping |
| Everything `context: "screen-light"` | Three of six sources are a dark-themed portal |

What went right, for balance: the 13 named colours are exact; the portal's own dark UI was suppressed as noise; mission, vision and tagline are verbatim; the three questions were the right three.

---

## 4. Coverage against ONBOARDING_RULES Part B

Status: **yes** = implemented, **part** = partly, **no** = missing. "Cheapest way" assumes the current structure: one page script, one MuPDF walk, `Measurement` → `analyze` → `master-brand`.

### Colours (B1)

| Item | Status | Cheapest way to add |
|---|---|---|
| B1.1 Text colour with area and size | yes | — |
| B1.2 Filled shapes: colour, area, position | part (no position; bbox area; no gradients, strokes, images) | Keep the bbox of the largest fill per colour and page in `Fill` (`measure.ts:143-146`, `webpage.ts:269-273`) |
| B1.3 Written values with names | part (hex only; group dropped; name inherited wrongly) | Keep `section` as `group` on `Declared`; refuse a label that is the section or a shared ancestor label; parse RGB/CMYK triples after the stop words |
| B1.4 Role of each region (button, link, error…) | part (heading/body/fill/background/divider by size and area) | Web: tag and ARIA role per run and per fill in the page script. PDF: needs region labels from the vision model (bigger) |
| B1.5 Usage restrictions | no | Quote-and-verify over `m.text` (section 5, item 3) |
| B1.6 Light and dark variants | no | Read `.dark` / `prefers-color-scheme` variable sets from stylesheets; or a second pass with emulated dark scheme |
| B1.7 On-colours by contrast | no | `contrast()` exists: compute for each palette colour against text and white in `master-brand.ts` |
| B1.8 Image colours | no | Bigger (k-means with pixel snap on the rendered PNG) |
| B1.9 Hidden values | part (`checkVisibility` on web; `visible: true` is hard-coded in evidence, `analyze.ts:67`) | Web: drop 1 px clipped text; PDF: compare text colour with the fill under it once bboxes are kept |
| B1.10 Third-party colours | no | Skip `iframe` subtrees and known widget selectors in the page script |
| B1.11 Office and browser defaults | no | A 10-entry list checked in `buildEvidence` → `noise = 0.8` |

### Typography (B2)

| Item | Status | Cheapest way to add |
|---|---|---|
| B2.1 Embedded font names | part (normalisation gaps, 2.6) | Fix `fontFamily`; compare on a normalised key |
| B2.2 Font, size, weight, colour per span | part (weight only as a style word; lost after aggregation) | Numeric weight in the web run key; keep `{family, weight, size}` rows in evidence or in a `type_usage` table |
| B2.3 Line height | no | Web: `cs.lineHeight / fontSize`. PDF: baseline distance of consecutive lines with the same run key (bboxes are already in `lines`) |
| B2.4 Letter spacing | no | Web: `cs.letterSpacing`. Declared: extend the regex at `master-brand.ts:224`. PDF: skip |
| B2.5 Role of each block (display, h1–h3, caption…) | part (heading vs body by size) | Web: tag name. PDF: cluster heading sizes, top three by size with a minimum character count |
| B2.6 Font group cross-check | no | `font.isSerif()` is already read for PDFs; `isMonospaced()` exists in MuPDF |
| B2.7 Case shares | no | Count upper-case-only samples per role in the walkers (cheap) |
| B2.8 Italic and underline | part (italic in the style word) | — |
| B2.9 Written type rules | part (one notation; three roles exported) | Section 5, items 2 and 3 |
| B2.10 Licence and fallback stack | no | Keep the full CSS stack and the `@font-face` sources from the page script |

### Spacing, shape, elevation, layout (B3–B5)

| Item | Status | Cheapest way to add |
|---|---|---|
| B3.1 Page size, orientation | no (area only) | Store width and height at `measure.ts:62-64` |
| B3.2 Margins | no | PDF: union bbox of `lines` and fills per page against the page box. Web: container `max-width` and side padding |
| B3.3 Grid | no | Bigger |
| B3.4 Gaps, base unit | no | Web: histogram of `gap`, `padding`, `margin` on block elements, snapped to 4 px; or read `--spacing` variables |
| B3.5 Fixed zones | no | Bigger (vision labels) |
| B3.6 Alignment | no | Web: `text-align` share |
| B4.1 Shadows | no | Web: `box-shadow !== "none"` count and the most common value |
| B4.2 Borders, hairlines | part (thin fills as `divider`; strokes ignored) | Web: `border-*-color/width`. PDF: implement `strokePath` with `stroke.getLineWidth()` |
| B4.3 Tonal layers | part (`surface` = second light neutral) | Follows from role rework (item 6) |
| B5.1 Corner radius | no | Web: `border-top-left-radius` on buttons, inputs, cards; or `--radius-*`. PDF: bigger |
| B5.2 Logo clear space, minimum size | no | Quote-and-verify, then a number regex on the quote |
| B5.3 Stroke weights | no | With `strokePath` |

### Assets, components, voice, do's and don'ts (B0, B7–B10)

| Item | Status | Cheapest way to add |
|---|---|---|
| B0.1 Name | yes (typed) | — |
| B0.2 Reference sentence | no | Quote-and-verify candidates → human picks |
| B0.3 Audience, B0.4 personality | no | Quote-and-verify |
| B0.5 Locale | no (`en-GB` fixed, `profile.ts:24`) | `document.documentElement.lang`; character statistics for PDFs |
| B0.6 Sector | yes | — |
| B0.7 Rebrand date, recency | no | — |
| Mission, vision, tagline | part (one line; exact headings) | Capture lines until the next heading-sized line |
| B10.1 Logo files | no | Web: header `img`/inline `svg`, `link[rel~=icon]`, `og:image`. PDF: `onImageBlock` and grouped vector paths at the top of page 1, cropped from the pixmap, then one vision label "logo: yes/no" |
| B10.2 Logo colours | no | SVG `fill` values from the inline logo |
| B10.3 Imagery | no | Vision label from a fixed vocabulary |
| B8.2 Web components | no | Buttons, inputs, cards in the page script: background, text, radius, padding, font |
| B8.3 Text/background pairs | no | With B8.2 and `contrast()` |
| B8.1, B8.4 Document blocks | no | Bigger |
| B7.1–B7.9 Voice | no | Quote-and-verify for tone and terminology; regex majority vote for date and number formats (B7.6); count `du`/`Sie` (B7.7); button labels from the page script (B7.4) |
| B9.1–B9.3 Do's and don'ts | no | Regex prefilter (never, only, always, don't, nie, nur, immer…) → model classifies and quotes → code checks the quote is a verbatim substring |
| `style_archetype`, `density` (contract) | no | A label from a fixed list by the vision model on the screenshot, shown to the human; `density` can also be measured as text area ÷ page area |
| Part D4 contrast rules | no | `contrast()` |
| Part D8 decision table | part | Section 5, item 9 |

---

## 5. Ranked improvements

Ranking = effect on the quality of generated slides and documents ÷ hours. Hours are estimates for one person who knows the code.

### Quick wins (about 1 h or less each)

**1 · Read CSS custom properties and `@font-face` on web pages** — ~1 h for capture and direct export, +1 h to score them
Files: `webpage.ts` (page script, `toMeasurement`), `measure.ts` (`Declared` gets `kind: "dimension"` and an `origin: "css-var"`), `master-brand.ts`, later `analyze.ts`.
Sketch: in the page script walk `document.styleSheets` inside `try/catch`; for style rules whose selector is `:root`, `html`, `body`, `.dark`, `[data-theme…]` or sits in a `prefers-color-scheme` media rule, collect every `--name`. Resolve each value on a probe element (`getComputedStyle(probe).color` after `probe.style.color = "var(--name)"`, same for `font-family`, `border-radius`) and convert with the existing `toHex`. Also collect `CSSFontFaceRule` family, weight, style and `src`. Role hints come from the variable name; add to `ROLE_WORDS`: background, foreground → text, muted → text-secondary, border, card/surface, ring/link, radius, mono. Cross-origin sheets throw on `cssRules`; fall back to CDP `CSS.getStyleSheetText` or skip.
Fills: `text_secondary`, `border_radius`, `mono_font`, fallback stacks, semantic roles, and the dark theme set. Give these rows authority 0.7 as BUILD_PLAN §5 says.

**2 · Make the typography export consistent and complete** — ~45 min
Files: `master-brand.ts`, `engine.ts:454-457`.
Sketch: (a) when a declared scale exists, take `heading_font` from the canonical name of its h1 row, and add `onboarding.typography_roles = { display, heading, body }` each with family, weight, size, line height (as a unitless ratio) and letter spacing; (b) extend the regex at `:224` with an optional `· -0.03em` group; (c) write canonical names into `type_scale[].font`; (d) on "both", keep both values on the token (`token.also = [other]`) and export them; (e) broaden the role regexes (`display|headline|title` → h1; `body( text)?|paragraph|copy` → body) and fall back to measured values per missing key; (f) convert px to rem (÷ 16) for the three contract keys and keep the original in the extension.

**3 · On-colours, contrast, usage shares and groups; stop minting group names as colours** — ~1 h
Files: `master-brand.ts`, `webpage.ts:128-132`, `:211-220`, `analyze.ts` (token gets `group`).
Sketch: keep `section` as `group`. In `labelFor`, return "" when the candidate equals the section heading or is shared by more than one hex in the same ancestor; a declared hex without a name then gets `name: null` and `group: "Gradients / Soft"` and is exported under `onboarding.gradients`, not as a palette colour. For each palette colour compute `on` = the better of the text colour and white, with the exact ratio, and `usage_share` = its mean area share on sources labelled `website`. Emit computed rules from the numbers, for example "white on the accent is 3.40:1; use the text colour", and "neutrals cover N % of the website; the primary under 1 %". Add the same data to `colors` consumers through the extension.

**4 · Tag-aware web runs: a measured scale with weight, line height and tracking** — ~1 h
Files: `webpage.ts:236-247`, `measure.ts` (`TextRun` optional fields), `master-brand.ts:93-109`.
Sketch: add `tag = el.closest("h1,h2,h3,h4,h5,h6,p,li,a,button,code,pre,blockquote,nav,footer")?.tagName`, numeric `weight`, `lineHeight / size`, `letterSpacing / size`, `textTransform` to the run and its key. The measured scale becomes: for each of h1, h2, h3 and p the mode by character count, not the maximum; ignore runs under 20 characters (this alone removes the 112 px specimen). `mono_font` = the family inside `code, pre, kbd`. Role for evidence: the tag when present, else the size rule. For PDFs use the three largest sizes with at least ~40 characters each, and treat bold at body size as a heading candidate (P7).

**5 · Secondary text and the README mismatch** — ~20 min
Files: `master-brand.ts:64-65`, `analyze.ts:324`.
Sketch: build a "muted text" list in `analyze`: neutral or near-neutral colours used as text with L between the text colour's L + 0.15 and 0.75, without the guide-styling noise, ranked by score. Export the first one; no 10 % bar. With item 1 a `--muted-foreground` declaration wins.

**6 · Assets and portal discovery from the page script** — ~45 min
Files: `webpage.ts` (script returns `assets` and `nav_links`), `measure.ts` (`Measurement.assets`), `master-brand.ts:160-166`, `engine.ts` (one sentence that offers the sibling pages).
Sketch: `link[rel~="icon"]` with its `media` → `favicon`, and light/dark variants; `meta[property="og:image"]` → `hero_images`; the first `img` or inline `svg` inside `header, nav, a[href="/"]` whose `alt`, `class`, `id` or `aria-label` contains "logo" → `logo_light` (absolute URL, or the serialised SVG saved next to the thumbnails, size-capped). Read the `fill` values of that SVG as colour evidence with role `logo`, weight 1.0. Return same-origin links from `nav, aside` so the guide can say "this portal also has Logos, Assets and Patterns; shall I read them?".

**7 · Font names: normalise, keep fallbacks, never ban the declared fallback** — ~45 min
Files: `measure.ts:185-201`, `webpage.ts:185-199`, `analyze.ts:105-114`, `:437-445`, `engine.ts:422-436`.
Sketch: add the acronym split `([A-Z]+)([A-Z][a-z])`, strip a trailing `LT|Std|Pro|Com|OT|TT|VF|Variable|W\d\d` token, move trailing style words out of the family. Compare families on `key = lower-case without spaces and without "variable"`; keep the nicest spelling for display. In the page script return the whole stack and map a pure system stack to `system-ui`. When an A/B answer would ban a family that is in the chosen family's own stack, write the rule as "use X; Y only as its fallback" and leave `banned` empty.

**8 · Radius, shadow and the primary button from computed styles** — ~45 min (partly covered by item 1 where variables exist)
Files: `webpage.ts:265-284`, `master-brand.ts:167-171`.
Sketch: in the fills loop `getComputedStyle` is already called; also read `borderTopLeftRadius` and `boxShadow`. For `button, [role=button], a` with a non-transparent background and `input`, record background, text colour, radius, padding and font. `border_radius` = the mode over buttons and cards; export `onboarding.components.button_primary` with its contrast ratio; `onboarding.elevation = "flat" | "shadows"` from the share of elements with a shadow.

### Bigger (2–3 h each)

**9 · Guide text → candidate rules, by quoting** — 2–3 h; highest effect on "does the slide feel on-brand"
Files: `engine.ts` (a step after `register` for sources labelled `brand-guideline`), `spark.ts`, `types.ts` (`Rule.source: "extraction"`, `status: "candidate"`), `master-brand.ts:119-135`, `:175`, the decide UI.
Sketch: code splits `m.text` into sentences and prefilters with the B9.1 word list plus short lines under a heading. The text model gets numbered sentences and returns `{index, kind, target}` from the fixed lists in ONBOARDING_RULES C3; it returns indices, not text, so it cannot write a value. Code copies the sentence, attaches the nearest declared token (a colour or family named in the sentence, or its section), and shows the candidates as one-click confirm cards. Confirmed ones go to `presentation_rules`; `tone_rule`, `audience`, `personality` fill `tone_of_voice`, `target_audience` and the Overview. On telli this would surface about ten rules that are in the stored text today.

**10 · Roles and scoring that do not assume a light page** — 2–3 h
Files: `analyze.ts:47-128`, `:198-223`, `:241-404`, `measure.ts:136-158`, `engine.ts:230-241`.
Sketch, in order of value:
(a) *Text by use, not by chroma:* the text colour is the most-used body-text colour of any chroma up to about 0.08 whose contrast against the background is at least 4.5:1; it leaves the chromatic pool.
(b) *Background by area, not by lightness:* the largest background per source, any lightness; set `context` to `screen-dark` when its L is under 0.3. For PDFs take the page colour from the pixmap that is already rendered (the most frequent pixel) instead of dropping full-page fills.
(c) *Comparable salience:* normalise each source's rows to shares within source × kind × role group, so every source distributes 1.0, then apply authority.
(d) *Independence:* group sources by host name (and PDFs by producer plus font set); count groups, not files, at `:220`; add the plan's "share < 0.4 → question".
(e) *Nearest family:* at `:260` choose the family with the smallest ΔE00, not the first.
(f) *Confirm card:* before "done", show the core tokens (primary, secondary, accent, text, background, heading, body) on one card for one click; this is where `secondary` is asked instead of guessed.

### Not in the top ten, worth a note

- Gradients on the web: parse `background-image` for `*-gradient(` and export the stops as a gradient, 45 min.
- Dark theme by a second pass with `Emulation.setEmulatedMedia` if item 1 finds no variable set, 1 h.
- PDF page size, margins and a logo crop from page 1, 2–3 h.
- A defaults list for B1.11 (`#0000EE`, `#1155CC`, `#0563C1`, `#4472C4`, the Office chart palette), 15 min.

---

## 6. Bugs

Ordered by how likely they are to produce a wrong value. All **[code]** unless marked.

| # | Where | Bug | Fix |
|---|---|---|---|
| B1 | `analyze.ts:429-433` | A confirmed value is restored by token path. Paths are assigned by rank and order (`color.accent`, `color.extra`, `uniquePath` suffixes), so after a new source the old value can land on a different token, with that token's name, evidence and score breakdown | Match on the previous value: restore only if the new token's candidates contain `old.value` within 2 ΔE00 (or the same family key) |
| B2 | `analyze.ts:220`, `:229` | "Fewer than 3 sources" tests the number of uploads, not the sources behind the leader; three pages of one site satisfy it | `d.top.files.size`, later independence groups |
| B3 | `master-brand.ts:64-65` | `text_secondary` needs a 10 % share; the built-in example has 5.95 %, so the shipped `example-master_brand.json` has `null` where the README table shows `#5B6672` **[out]** | Item 5 |
| B4 | `master-brand.ts:94-106` | h1 = maximum size over all sources with px and pt compared as bare numbers; specimen glyphs count; h2 is never set | Item 4 |
| B5 | `master-brand.ts:88-91` | A declared scale whose role names do not match three exact patterns yields `null` and blocks the measured fallback | Item 2 (e) |
| B6 | `measure.ts:192-196` | "ABCDiatype" and similar names are not split, so the brand face in a PDF becomes a rival of the declared face | Item 7 |
| B7 | `webpage.ts:177`, `:239` | Alpha 0.5–1 is flattened to the base colour; text with alpha under 0.5 is skipped, including its characters and its line (declared values on that line are lost) | Composite against the nearest opaque ancestor background before converting |
| B8 | `webpage.ts:185-199` | A system-font stack returns "Segoe UI" or "Roboto"; the literal "System font" can become a token value and a rule ("Set body text in System font") | Item 7 |
| B9 | `analyze.ts:260` | First-match family assignment (C4) | Item 10 (e) |
| B10 | `analyze.ts:301`, `:354`, `:416` | `round(share) \|\| (declared ? 1 : 0)`: a declared value with zero usage gets confidence 1, as does any single candidate | Confidence = a function of independent sources and authority, capped below the confirmed level |
| B11 | `measure.ts:141`, `color.ts:18-26` | The colour space is ignored: one component is always grey, three always RGB | Check `colorspace.getType()`; for anything but Gray/RGB/CMYK read the colour from the rendered pixmap at the centre of the box, or mark the row `approx` |
| B12 | `measure.ts:263-267` | A PDF statement is cut to one visual line but exported as verbatim | Join following lines until a gap or a size change |
| B13 | `engine.ts:191-193`, `analyze.ts:37-39` | Documents over 4 pages: one label for all pages. Page 4 of a 4-page file: the label of page 1 | Label the first three pages always; fall back to the nearest labelled page |
| B14 | `measure.ts:203-211`, `:259` | "Primary text" → hint `primary` | Test compound words first (`text`, `background`, `border` beat `primary`/`secondary` when both occur) |
| B15 | `measure.ts:140` | Full-page fills are dropped without replacement, so PDFs carry no background evidence | Item 10 (b) |
| B16 | `engine.ts:427-435` | A font rule is `blocking` with `banned: [rejected]` even when the rejected family is the declared fallback of the chosen one **[live]** for telli | Item 7 |
| B17 | `analyze.ts:66-67` | `approx` and `visible` are constants | Set `approx` for folded 2–5 ΔE00 values and naive CMYK; set `visible` from the walkers |
| B18 | `webpage.ts:235` | `r.width < 1` lets 1 × 1 px screen-reader text through | Use `<= 1` or check `clip`/`clip-path` |

---

## 7. Not checked

- Nothing was run: the failure modes marked [infer] and the font-name table in 2.6 are derived from the code by hand.
- The live check used static HTML and inline CSS from two brand-hub pages and the homepage. Values behind JavaScript, hover states and the pages Logos, Assets and Patterns were not opened.
- Whether MuPDF's structured-text colour and the naive CMYK formula really differ on a CMYK brand guide (P4) needs one CMYK PDF.
- Whether Chrome exposes custom properties through `computedStyleMap()` on the root element was not tested; the stylesheet walk in item 1 does not depend on it.
- The generation engine's loader (`src/models/brand.py` on another branch) was not read; statements about what a generator does with a value are assumptions.
- A live Firecrawl check was not possible: the connected account was out of credits on 28 Nov.
