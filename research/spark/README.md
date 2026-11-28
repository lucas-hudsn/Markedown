# Spark research: better onboarding, better tokens

*Sat 28 Nov 2026, branch `spark-research` (based on `onboarding`). The eight reports are research only. Batches 1 and 2 below were then implemented in `onboarding/` on the same branch (see "What is checked" in `onboarding/README.md`). Still open: the generator half of item 3 (`brand.py` on the generator branch), hover and pressed states from item 10 (their constants come from the academic-only dataset), a confirm step for the logo, and batch 3.*

Eight agents worked in parallel on one question: how does onboarding get from scanned documents and web pages to design tokens and a design JSON that downstream agents can trust, and does the scraped DESIGN.md dataset (DesignSpecs, 36,906 files) help?

## Reports

| # | Report | Answers |
|---|---|---|
| 01 | [Pipeline audit](01-pipeline-audit.md) | Where the current code drops or distorts information; 18 bugs with file and line |
| 02 | [Extraction experiments](02-extraction-experiments.md) | What code can measure beyond today, tested on 23 PDFs and 3 office files |
| 03 | [Spark models](03-spark-models.md) | Which local model for which labelling task; about 290 calls on the DGX Spark |
| 04 | [DesignSpecs census](04-designspecs-census.md) | What the dataset contains and how much is copies or generator output |
| 05 | [DesignSpecs utility](05-designspecs-utility.md) | Seven hypotheses on whether the dataset improves extraction |
| 06 | [State of the art](06-state-of-the-art.md) | Tools and heuristics for website and document → tokens |
| 07 | [Design JSON schema](07-design-json-schema.md) | `master_brand.json` v2: schema, telli example, derivation layer |
| 08 | [Flow and discovery](08-flow-and-discovery.md) | Finding sources from one URL, question budget, competitor onboarding |

Prototypes are in [`experiments/`](experiments/), the v2 schema in [`schema/`](schema/).

## What to do, in order

### Batch 1: correctness (about half a day, highest return)

| # | Change | Why | Where | Effort |
|---|---|---|---|---|
| 1 | Convert fill colours through MuPDF instead of by hand; read strokes | Spot colours at 100 % tint come out white and CMYK is converted naively. In one print PDF all 297 Pantone fills read `#FFFFFF`. Print-ready brand PDFs are the highest-authority source and the worst hit | `measure.ts`, `color.ts` | ~25 lines + 1 h |
| 2 | Add an empty-think prefill for `qwen3-vl` | The fallback vision model ignores `think:false`, spends its whole token budget on hidden thinking and returns nothing. Reproduced: 160 tokens, empty answer; with the prefill, a valid answer in 10 tokens | `spark.ts` | 15 min |
| 3 | Never let a `null` turn into a brand fact | The generator replaces every null with a generic default (`#3B82F6`, JetBrains Mono, a stock tone of voice). Export a status per field and have the generator treat `defaulted` as not-brand. Do not invent a secondary: half of real systems have none | `master-brand.ts`, generator `brand.py` | 2 h |
| 4 | Typography export that agrees with itself | telli exports ABC Diatype for headings with the 52 px size that belongs to Tiempos. The measured fallback takes the largest size and compares px with pt | `master-brand.ts` | 1–2 h |
| 5 | Three small bugs | Confirmed answers restored by rank-dependent path; thin-evidence rule counts uploads; multi-file drop takes only the first file | `analyze.ts`, `cards.tsx` | 1 h |

### Batch 2: more signal from the same sources

| # | Change | Evidence | Effort |
|---|---|---|---|
| 6 | Read CSS custom properties and `@font-face` as role hints, with a framework-default blocklist | Nothing reads `--*` today; fills radius, mono, secondary text, dark set. One test site's `--primary` was the Bootstrap default, hence the blocklist | 1–2 h |
| 7 | Find written CMYK, RGB, Pantone and RAL values and join each to the swatch drawn beside it | 42 of 44 on four real guides against 11 today; the join caught guides contradicting themselves | 2–3 h |
| 8 | Logo: web fallback chain plus PDF candidates, labelled by `gemma4:12b` | Correct mark is candidate 1 or 2 on 10 of 13 PDFs; web chain found a candidate on 5 of 5 sites | 3–4 h |
| 9 | Colour roles without the light-page assumption | Background is dark in 27 % of authored systems, the primary is a neutral in 24 %. Use main-button fill and contrast on background, not chroma ("most chromatic = primary" is at chance) | 2–3 h |
| 10 | Derivation layer: computed on-colours, secondary text, border, hover, ramp, each marked `derived` | White on telli's secondary is 4.35:1. 18 % of real `on-primary` pairs fail 4.5:1, so compute, never copy | 2–3 h |
| 11 | Brand-guide text → candidate rules: the model returns sentence indices, code copies the text, a human confirms | telli's real rules sit unused in page text; local models quoted verbatim in 219 of 221 cases. Run only on guideline pages | 2–3 h |
| 12 | PPTX and DOCX theme reader | 27 of 27 placeholder boxes, 13 of 13 planted style values | 4–6 h |

### Batch 3: the flow

| # | Change | Effort |
|---|---|---|
| 13 | Batch "looks right" confirm, plus question priority with a cap (2 for the demo, 10 for a real onboarding) | 3 h |
| 14 | Rendered proof: the same mini slide with option A and option B, and as the final step | 3–4 h |
| 15 | Source discovery from one URL, with a random-path control request | 2.5–3 h |
| 16 | Adopt `master_brand.json` v2 (v1 keys unchanged; DTCG token tree; status per token). The generator must exclude `tokens` from its prompts: v2 is about 125k characters | staged |

## Model routing on the Spark

- **Page type and regions:** `gemma4:12b`, clean 720 px image, coordinates in text, one key per region. 98 % on 83 regions, about 5 s per page. The 7-field schema costs 22.5 s per page for the same accuracy.
- **Cross-check:** `qwen3.8:27b` text-only on PDFs; a disagreement becomes a human question.
- **Colour roles:** code first. Only `qwen3.8:27b` beat the area rule, by one case in 33.
- **Do not use** `qwen3-vl:32b` (52 s per page, no gain) or `qwen2.5vl:7b` for these tasks.
- **Never a model's job:** any value, choosing between near colours, confidence scores.

## The DesignSpecs dataset: verdict

**Not trash, but a ruler, not a teacher.**

- By file count 81 % is not real brand data: 53 % catalogue and template copies, 28 % Google Stitch exports. The usable core is about 6,700 unique files; 465 pass a strict quality bar.
- **It does not help** to learn colour roles, predict unmeasured fields, retrieve similar brands or supply few-shot prose. Sector adds nothing.
- **It does help** in four ways:
  1. It exposed five wrong assumptions in `analyze.ts` (item 9). Fixing them ships no dataset numbers.
  2. Derivation rules with support counts (hover, pressed, h2 from h1).
  3. A canonical 10-role vocabulary and synonym map.
  4. Evidence for the pipeline's design: independent descriptions of the same famous brand agree on the exact primary only 66 % of the time, while the colour is somewhere in the palette in 89 %. Values are easy; roles need a human.
- **Licence:** academic use only, and 70 % of files carry no licence. Aggregates derived from it in a product are a team decision. For fixtures, re-fetch the 133 permissively licensed gold files from their source repos.

## Limits of this research

- Samples are small: 3 keyed pages for the model benchmark, 23 PDFs for extraction, 5 companies for discovery.
- Tool accuracy figures in report 06 are the vendors' own; nothing was run against a live site.
- No German brand guide, no real corporate DOCX, no scans and no web screenshots were tested.
- The DESIGN.md projection of v2 was not linted; the quality-score weights are first guesses.
- `mupdf` is AGPL; check before shipping as a product.
