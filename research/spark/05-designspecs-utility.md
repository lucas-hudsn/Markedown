# 05 · Does the DesignSpecs dataset help onboarding, or is it trash?

Sat 28 Nov 2026. Seven hypotheses, each tested with a small experiment on the 17,240 unique DESIGN.md files of DesignSpecs (arXiv 2611.17713). Scripts are in `experiments/designspecs/utility_*.py`; the aggregate draft is `experiments/designspecs/priors.draft.json`.

## Answer

**Not trash, but it is not a model of brands either.** It is useful as a ruler, not as a brain:

- **It cannot do the hard part.** Which colour is the primary, the secondary or the accent is not recoverable from colour values. Hidden-name test on authored files: secondary is recovered in 34 % of files and accent in 48 %. Finding the primary among all colours of a file works in 37 % of files. The pipeline's own signal (how much a colour is used) is not in the dataset at all.
- **It cannot predict what we do not measure.** Radius, spacing base, body size and type ratio are predicted 3 to 6 accuracy points better than "always say the most common value". Sector adds nothing. So the dataset gives **one set of plain defaults**, not brand-specific guesses.
- **It does give four cheap, concrete things:** (1) a stress test that found five wrong assumptions in `analyze.ts`, (2) derivation rules with numbers for the fields we leave `null`, (3) a vocabulary and synonym map, (4) plain defaults to replace the engine's `#3B82F6`-style fillers.
- **Half of it is one generator.** 46 % of the unique files (and 89 % of the lint-clean ones) are Stitch Material-3 output with 47 algorithmic colour roles. Anything learned from "lint-clean files" is learned from Stitch. Every number below is split by that.

Licence: DesignSpecs is academic-use only. Nothing here copies file contents. Whether even **aggregates** derived from it may sit in a commercial product is a question the team has to decide; see the last section.

## Setup that all experiments share

| | |
|---|---|
| Parsed | 17,239 of 17,240 unique files (1 YAML error). `utility_parse.py` writes a cache outside the repo |
| **m3** stratum | file carries ≥ 20 of the 47 Material-3 role names: 7,980 files (46 %), 7,056 repository groups. 98.0 % have zero linter warnings, 1.1 % have components, 1.1 % have a Do's & Don'ts section |
| **authored** stratum | everything else: 9,260 files, 6,794 repository groups. 10.2 % have zero warnings, 82.7 % have components (median 6), 78.6 % have Do's & Don'ts |
| **authored, no defaults** | authored, and the primary is neither a framework default (Tailwind 500/600, Material, Bootstrap, Ant, iOS; list in `utility_common.py`) nor copied into ≥ 10 repositories (brand-clone collections) |
| Repository group | files that share a repository are one group (union-find). "What do people pick" counts one file per group |
| Lint-clean | 8,772 files, of which 7,823 are m3. The brief asked for "all lint-clean files"; that would be 89 % generator output, so I report by stratum and add a clean subset where it matters |

The sibling census covers duplicates, clones and licences in detail. I only dedupe as far as each test needs.

---

## H1 · Role-assignment prior: **marginal**

**Method** (`utility_h1_roles.py`). Nine canonical roles: primary, secondary, accent, background, surface, text, text-muted, border, error (synonym map in the script). Per file: one colour per role, names hidden, order shuffled, one record per distinct core palette (12,449 → 10,961). Features are values only, relative to the file: OKLCH L, C, hue, lightness and chroma rank, contrast to the lightest and darkest colour, and so on. 5-fold GroupKFold; a group is "shares a repository **or** the same (primary, background) pair", so templates and brand clones never sit on both sides. A colour value that carries two roles (background = surface) accepts either.

Four methods:
1. **dumb**: most chromatic = primary, lightest = background, darkest = text (the brief's baseline).
2. **hand rules**: theme detection, red = error, neutrals by distance. No dataset knowledge.
3. **prior table**: 9 roles × 8 numbers (lightness position, chroma, relative chroma, red-hue rate), Gaussian score, one-to-one assignment. This is what a small `priors.json` could hold.
4. **learned**: gradient boosting on all features, one-to-one assignment.

**A. Label every colour (closed set).** Share of colours with the right role:

| Stratum | files / groups | dumb | hand rules | prior table | learned | learned: whole file right |
|---|---|---|---|---|---|---|
| m3 generated | 7,333 / 4,237 | 28.0 % | 30.4 % | 50.6 % | **90.8 %** | 68.4 % |
| authored | 3,628 / 1,970 | 38.6 % | 50.1 % | 62.4 % | **73.6 %** | 32.0 % |
| authored, no defaults | 2,714 / 1,675 | 38.8 % | 49.5 % | 63.9 % | **73.8 %** | 32.1 % |
| authored, no defaults, lint-clean | 546 / 421 | 27.9 % | 39.1 % | 57.5 % | **65.7 %** | 22.0 % |
| train on m3 → test on authored, no defaults | 7,333 → 2,714 | | | 18.1 % | 46.9 % | |

Recall per role, authored without defaults (learned / prior table / hand rules):

| Role | n | learned | prior table | hand rules |
|---|---|---|---|---|
| error | 1,371 | 94 % | 86 % | 27 % |
| text | 2,396 | 87 % | 86 % | 88 % |
| border | 2,074 | 87 % | 78 % | 41 % |
| text-muted | 1,842 | 85 % | 81 % | 70 % |
| primary | 2,714 | 73 % | 60 % | 53 % |
| surface | 2,335 | 69 % | 52 % | 39 % |
| background | 1,979 | 65 % | 53 % | 61 % |
| accent | 1,124 | **48 %** | 35 % | 11 % |
| secondary | 994 | **34 %** | 25 % | 25 % |

**B. Which brand colour is the primary?** Files with at least two distinct chromatic colours among primary, secondary and accent. This is the decision `analyze.ts` actually makes.

| Stratum | files | random | most chromatic | darkest | highest contrast on background | learned |
|---|---|---|---|---|---|---|
| authored | 1,008 | 45.2 % | 47.0 % | 63.8 % | 61.9 % | 69.4 % |
| authored, no defaults | 811 | 45.3 % | 43.9 % | 64.9 % | 65.5 % | 68.9 % |
| authored, no defaults, lint-clean | 216 | 43.4 % | 44.4 % | 62.5 % | 60.2 % | 56.5 % |

**C. Find the primary among all colours of a file** (mean 15 colours, authored without defaults, n = 2,658): random 8 %, most chromatic 27 %, learned top-1 **37 %**, learned top-3 71 %.

**What the data says about roles** (authored without defaults; ranges in `priors.draft.json`):
- Primary: OKLCH L 0.25 / 0.54 / 0.80 (p10/p50/p90), C median 0.13. It is a **neutral** (black or grey) in 16 % of these palettes, although pure black and white are already removed as framework defaults; over all authored repository groups it is 23.6 %.
- "Secondary" is a **neutral grey in 46 %** of files (C median 0.039). In real files the word often means "secondary button", not "second brand colour".
- Accent is lighter than primary (L median 0.66 against 0.54).
- There is **no harmony rule.** Primary to accent: same hue 30 %, analogous 15 %, contrasting 40 %, complementary 15 % (n = 546). Primary to secondary looks the same (n = 332).
- Primary against background: contrast median 5.7:1; ≥ 4.5:1 in 70 %, ≥ 3:1 in 86 %.
- The primary is the most chromatic colour of its file in only 28 % of authored files.

**Verdict: marginal.**
- A learned prior is far better than the dumb heuristic on paper (74 % against 39 %). But the gain sits in roles the pipeline already gets from usage (text, border, background, error). In the roles it struggles with, values carry little: secondary 34 %, accent 48 %.
- For "which brand colour is primary", a one-line rule (the one with the higher contrast against the background) reaches 65 %. The model adds 4 points, and on the lint-clean subset it is worse than the rule. That is not worth shipping a model.
- The Material-3 half teaches nothing transferable: trained on it, the model scores 46.9 % on authored files, below the hand rules.
- **Two findings to act on.** "Most chromatic = primary" is no better than chance (44 to 47 % against 45 %): never use it. And the 72-number table is good enough to **flag** an implausible assignment (a "background" at L 0.4) or to pre-order the options of an A/B question. It is not good enough to assign roles by itself (whole file right in 18 %).
- Not testable here: the pipeline's main signal is usage share. DESIGN.md files carry no usage, so the dataset cannot tune `ROLE_WEIGHT` or the question thresholds.

---

## H2 · Gap-filling priors: **useless as prediction, fine as defaults**

**Method** (`utility_h2_gapfill.py`). One file per repository group (9,851; authored 2,835). Inputs are what onboarding can measure: primary L/C/hue, neutral primary or not, dark or light background, heading and body font class, number of colours, 18 sector/use-case keyword flags from name, description, repo description and topics. Targets are what it cannot measure. Baseline: the most common value (or the median) of the training folds. 5-fold GroupKFold.

Authored files:

| Target | n | Global default | Baseline | Conditional model | Gain |
|---|---|---|---|---|---|
| Default radius (exact px) | 2,203 | 8 px | 39.0 % right | 41.7 % | +2.6 pts |
| Radius bin (sharp / soft / round / pill) | 2,203 | soft 3–8 px | 61.7 % | 66.7 % | +5.0 pts |
| Spacing base (4 / 8 / other) | 2,514 | 4 px | 56.0 % | 62.5 % | +6.4 pts |
| Body size (px) | 2,639 | 16 px | 46.8 % | 51.6 % | +4.9 pts |
| Body line-height | 2,405 | 1.5 | MAE 0.065 | 0.064 | −3 % |
| h1 / body ratio | 1,858 | 2.35 | MAE 0.66 | 0.57 | −13 % |
| Adjacent type-scale ratio | 2,185 | 1.18 | MAE 0.086 | 0.078 | −10 % |

In the m3 stratum the gains are smaller still (0 to 2 points). Any leak between copies of a template in unrelated repositories would favour the model, so the true gain is at most this.

**Sector priors (prior work, `research/designspecs/sector-priors.json`): no usable signal, confirmed.** Its own finding was "the 5 sectors barely differ". With 18 keyword flags as model inputs the picture is the same: median radius is 8 px in 14 of the 17 keyword groups with n ≥ 40 and 10 px in the other three (mobile, commerce, hospitality; n = 54 to 157). One caveat on that file: its "soft 3–8 px 81 %" is inflated by Stitch, whose radius is a three-way preset (4/8/12/16/24: 58.7 %, 2/4/6/8/12: 35.2 %, 8/16/24/32/48: 5.0 % of m3 files). Authored files say soft 62 %, round 34 %.

**The defaults** (authored, one per repository group; all in `priors.draft.json`):

| Field | Default | Spread |
|---|---|---|
| `border_radius` | 8 px | 8: 39 %, 6: 14 %, 12: 13 %, 10: 10 %, 4: 7 % |
| Radius scale | sm 4 / md 8 / lg 12 / xl 16 / full | names sm, md, lg in 54–61 % of files |
| Spacing | base 4 px; xs 4 / sm 8 / md 16 / lg 24 / xl 32 | 91 % of all spacing values are multiples of 4; that exact set in 24.5 % of the files that use xs–xl, 4/8/12/16/24 in 19.8 % |
| Body size | 16 px | 16: 47 %, 14: 27 %, 15: 11 % |
| Line-height by size | ≤ 14 px: 1.4 · 15–18: 1.5 · 19–28: 1.33 · 29–48: 1.2 · > 48: 1.08 | n = 3,600 to 32,286 type levels per bin, both strata |
| Tracking on sizes ≥ 32 px | −0.02 em | negative in 92 % |
| h1 / body | 2.35 | p25 2.0, p75 3.0 |
| Mono font | `ui-monospace` stack | 45.7 % of authored files name a mono family: JetBrains Mono 29 %, ui-monospace 18 %, Geist Mono 11 %, IBM Plex Mono 9 % |
| Secondary colour | **none** | of 3,238 authored groups with a primary, 50.2 % have neither secondary nor accent |

**Verdict: useless as conditional prediction, real as a defaults block.** The last row matters most: today a `null` secondary becomes `#3B82F6` downstream. The data says half of real systems have no secondary at all, and when they do it is a grey as often as a colour. A missing secondary should stay missing, or be filled with a neutral, never with a blue.

---

## H3 · Derivation rules: **helps**

**Method** (`utility_h3_derive.py`). Each distinct value pair counts once. Authored files unless stated. L and C are OKLCH.

| Derive | Rule | Support |
|---|---|---|
| `on-primary` | white if white reaches 4.5:1 on the primary, else near-black | agrees with 81.0 % of 1,551 authored pairs and 98.5 % of 2,961 m3 pairs. Pure white in 65.7 %, near-black in 21.7 %, tinted with the primary's hue in 4.3 %. **18.1 % of authored pairs use white although it fails 4.5:1**: compute it, never copy it |
| `on-error` | same rule | agrees with 76.9 % of 117 pairs; 22 % use white below 4.5:1 |
| Hover, light theme | L − 0.06, chroma × 0.9, same hue | darker in 85.2 % of 412 pairs; ΔL p25/p50/p75 −0.076 / −0.060 / −0.047 |
| Hover, dark theme | L + 0.04 to + 0.06 | lighter in 64.9 % of 111 pairs |
| Pressed / active | L − 0.08, chroma × 0.87 | darker in 92.8 % of 414 pairs |
| Soft tint (`primary-soft`, `-light`, `-subtle`) | L + 0.31, chroma × 0.26 | lighter in 94.2 % of 537 pairs |
| Disabled | L + 0.25, chroma × 0.48 | lighter in 93.0 % of 172 pairs |
| `primary-container` | no rule worth using | authored n = 107 only; m3 is the Material algorithm (ΔL ±0.09) |
| **Secondary text** | L = L_text + 0.38 × (L_background − L_text), then raise to 4.5:1 | n = 2,239. Median L error 0.054 against 0.065 for "always the same grey"; within 0.05 L in 47 % against 40 %. Real contrast against background: median 5.2:1, but only 71.6 % reach 4.5:1 |
| **Border / hairline** | L = L_text + 0.88 × (L_background − L_text), about 1.3:1 on the background | n = 2,235; within 0.05 L in 76 % against 66 % for a constant |
| Surface | same as background, or 0.03 L away | equal in 10.5 %; otherwise ΔE00 median 2.6 |
| Neutral tint | **no rule** | backgrounds: 56 % pure grey, 41 % tinted. Of tinted ones, 47 % share the primary's hue (± 30°; chance is 17 %). Text: 40 % pure, 46 % tinted, 61 % of those in the primary's hue |
| Middle heading (`h2`) | h2 = 0.75 × h1 | within 10 % of the real value in 72.4 % of 239 authored groups (h1/h2/body) and 79.6 % of 4,657 groups (headline-lg/md) |
| Type scale step | 1.17 between adjacent levels | median 1.167 in both strata (26,893 authored steps), but wide: 18 % of steps are ≥ 1.4 |
| Type levels | authored: body, label, display, title, headline, caption (5–10 levels); m3: body-md, body-lg, headline-md, headline-lg, label-md, label-sm, display-lg (7–9 levels) | modal sizes: display 32, headline 24, title 18, body 14–16, label 12; m3: display-lg 48, headline-lg 32, headline-md 24, body-lg 18, body-md 16, label-sm 12 |
| Spacing | multiples of 4 | 91.0 % of authored values, 98.8 % of m3 values. Multiples of 8 only 64.6 % |
| Radius | no grid | only 61.5 % of authored radius values are multiples of 4 (6, 10 and 14 px are common) |

Worked on the two example brands (computed, not copied from anywhere):

| | telli | specimen |
|---|---|---|
| `text_secondary` (today `null`) | `#6E6E6E`, 4.89:1 on the background | `#68737F`, 4.83:1 |
| Border | `#DDDDDD`, 1.30:1 | `#DDE3E9`, 1.29:1 |
| Primary hover / pressed | `#0040C0` / `#003BB5` | `#0041B8` / `#003CAE` |
| `on-primary` | white (6.55:1) | white (6.69:1) |
| On the accent | **black**: white on telli's orange is 3.40:1 | **black**: white on the amber is 1.83:1 |
| `h2` | 39 px by rule; telli declares 36 px (8 % off) | 22.5 pt (today `null`) |

**Verdict: helps.** None of these rules needs the dataset to exist; a designer could write them down. What the dataset adds is the constants and the honest support: the rules for hover, pressed, on-colours, border and h2 hold in 72 to 93 % of real files, the secondary-text rule is only slightly better than a fixed grey, and neutral tinting has no rule. Every derived value must be marked `derived` (never `measured`) and stay unconfirmed.

---

## H4 · Naming vocabulary: **helps**

**Method** (`utility_h4_vocab.py`). Prior `p3_vocab.py` counted names in lint-clean files, which is 89 % Stitch. Here: one file per repository group, split by stratum, and each authored colour name gets a **value profile** (where its lightness sits between text = 0 and background = 1 in light themes, chroma, share of neutrals), so a synonym is backed by values and not by the word.

Authored colour names, share of 6,794 repository groups: primary 52 %, surface 41 %, ink 33 %, border 28 %, success 26 %, accent 24 %, muted 24 %, warning 24 %, secondary 22 %, background 20 %, danger 19 %, on-primary 18 %, canvas 17 %, error 15 %, text 14 %, hairline 12 %, text-muted 12 %, line 11 %, primary-hover 10 %. The m3 stratum uses the 47 Material names in 98–100 % of files and nothing else.

**Recommended canonical set for the exporter and the A/B questions** (10 roles): `primary`, `on-primary`, `secondary`, `accent`, `background`, `surface`, `text`, `text-muted`, `border`, `error`. Plus `success` and `warning` as custom names when a brand has them.

| Canonical | Synonyms seen (position 0 = text … 1 = background, light themes) | DESIGN.md key on export |
|---|---|---|
| primary | brand, brand-primary | `primary` |
| on-primary | primary-foreground, on-accent, on-dark (1.0) | `on-primary` |
| accent | tertiary, highlight | `tertiary` |
| background | canvas, paper, bg, page, ground (0.96–1.0) | `background` |
| surface | card, panel, surface-card, surface-raised, surface-elevated (1.0) | `surface` |
| text | ink, on-surface, on-background, foreground, text-primary (0.0) | `on-surface` |
| text-muted | muted (0.40), text-muted (0.38), muted-foreground (0.40), ink-muted (0.36), text-secondary (0.32), ink-secondary (0.27), ink-soft (0.24), body (0.22) | `on-surface-variant` (m3: 0.23) |
| border | border (0.90), hairline (0.90), line (0.89), rule (0.88), border-subtle (0.92), hairline-soft (0.93) | **`outline-variant`** (m3: 0.80) |
| border-strong | border-strong (0.82), hairline-strong (0.77), line-strong (0.81) | `outline-variant`; only a mid-grey maps to `outline` (m3: 0.46) |
| error | danger, destructive | `error` |

Three corrections to what we planned:
- **`border` is not `outline`.** Material's `outline` sits in the middle between text and background (0.46). Authored `border`, `hairline` and `line` sit at 0.88–0.93, where Material's `outline-variant` is. `export-profile.md` lists both keys for hairlines; the data says use `outline-variant`.
- **`secondary` is ambiguous** (neutral in 48 % of authored groups). The A/B wording should ask "second brand colour" or "colour of secondary buttons", not "secondary".
- **`muted` is ambiguous** too: a text colour in most files, a background tint in some (identical to `secondary` in 5 %).

Typography names: authored files use short names (body 63 %, label 44 %, display 39 %, title 32 %, headline 25 %, caption 18 %, mono 16 %); the Material names (`body-md`, `headline-lg` …) dominate only in m3. Either passes the linter; `export-profile.md` already chose the Material names.

Components (authored, 82.7 % of files have some): button-primary 60 %, button-secondary 32 %, button-primary-hover 26 %, card 26 %, input 22 %, button-ghost 13 %, button-outline 8 %, button-danger 8 %, chip 6 %, badge 4 %. Properties in use: backgroundColor, textColor, rounded, padding, typography, height.

**Verdict: helps.** One hour of work, a 1 KB synonym map, and it serves three places: the exporter's key mapping, the DESIGN.md importer (S3), and the words in A/B questions.

---

## H5 · Retrieval and few-shot value: **useless for prose; the "boilerplate" premise is wrong**

**Method** (`utility_h5_retrieval.py`). Distance = weighted OKLab distance over primary, background, accent/secondary, text, plus a small penalty for a different font class. Corpus: 12,517 files with primary and background.

**The two example brands.**
- telli (blue `#004FE1`, orange accent, off-white): the 10 nearest palettes are all within 8° of the primary hue, distance 0.056–0.078 (corpus median 0.228). So the retrieval is **coherent as colour matching**. But 6 of the 10 are Stitch output with no Do's & Don'ts at all, 2 have none either, and the 2 that have bullets (TysAIs/xPST, kanggihoo/kiwoom-rest-api) are a cross-posting tool and a crypto-market dashboard. Their rules are about their own product (data sources, platform conventions, screen composition). Bullets that name a concrete token or value: 1 of 27.
- Specimen (blue `#0050D8`, amber accent, white): 6 of the 10 neighbours have bullets. Two are entries of a brand-clone collection (kwakseongjae/oh-my-design, MIT) with token-specific rules about a third party's brand; the others include a media tool, a fitness prototype and a slide-template skill, written in Indonesian, Portuguese and Japanese.

**Is palette similarity a proxy for "similar brand"?** No. 400 random authored queries, nearest neighbour from another repository group with a different primary: it shares a use-case keyword category with the query in 18.1 % of cases, a random file in 16.7 % (n = 216 queries that have a category). The Do's & Don'ts of neighbours are not more alike than those of random pairs in any way that matters (TF-IDF cosine 0.061 against 0.032, both near zero).

**How repetitive are Do's & Don'ts?** 5,342 authored repository groups have the section, 59,920 bullets, median 10 per file, 13 words each; 55 % are "do", 45 % "don't". After normalising case, markup, hex codes and numbers:
- 55,016 distinct bullets. Only **10.4 %** of bullets occur in a second repository group, and 3.5 % in ten or more.
- The top-200 list covers **4.8 %** of all bullets exactly and 5.2 % with near-duplicates (cosine ≥ 0.6). Its most common entry appears in 37 groups, and the head of the list is the brand-clone collections repeating themselves, not generic advice.
- 28.9 % of bullets name a concrete token, hex value or px size.

So the bullets are **not boilerplate**. They are the opposite: each is written for one product, which is exactly why they do not transfer to another brand.

What does transfer is the **topic mix**, as a checklist of what a rules section covers (share of the 5,342 files with at least one bullet on the topic): components and buttons 74 %, gradient/glass/decoration 64 %, elevation/shadow/border 59 %, typography 55 %, colour usage and accent restraint 53 %, imagery/icons/logo 48 %, spacing/layout 46 %, contrast and accessibility 45 %, motion 39 %, shape/radius 37 %, voice and copy 30 %, dark/light mode 22 %.

**Verdict: useless as few-shot material for our rules.** Our rules come from confirmed answers with a good and a bad example, which is stronger than borrowed prose. Keep only two things: the topic checklist (which gaps to ask about), and the bullet shape that 29 % of real bullets have: one rule, one named token or value.

---

## H6 · Linter as checklist: **helps a little; mostly covered already**

`utility_h6_lint.py`. `export-profile.md` has the rules. New here:

1. **"Lint-clean" measures the generator, not quality.** 98.0 % of m3 files have zero warnings, because 98.9 % of them have no components and three of the checks only fire on components. Authored files: 10.2 % clean, median 12 warnings, p90 54. Do not use clean as a quality filter for anything.
2. **A typography token must be a map.** The single largest source of warnings (49,194 of 58,900 unknown-property warnings) is a token written as a bare string or list, such as a font stack: the linter then reports one warning per character or item. The same happens in components (21,334 of the broken-ref warnings). Guard: every typography value is `{fontFamily, fontSize, …}`; a font stack is one quoted string inside it.
3. **Contrast failures** (9,785 pairs in 3,377 files): median 2.61:1. 42.3 % sit between 3:1 and 4.5:1 (white on a mid-tone brand colour), and the 10th percentile is 1.0:1 (textColor equals backgroundColor: ghost and transparent variants). By component: buttons 36 %, badges/chips/status 17 %, nav/tabs/links 11 %, hover/active states 9 %, disabled 7 %. This matches H3: 18 % of authored `on-primary` choices fail 4.5:1.
4. **Component keys people try that do not exist:** border (6,538), type and use (4,190 each), borderColor (2,834), description (2,620), background (1,760), states (1,639), radius (1,126), hover, shadow, color. Typography: use (3,525), textTransform (1,582), weight, size, color, family.
5. **Ignored top-level maps:** motion (210 files), radius, canvas, layout, radii, breakpoints, colors-dark, grid, shape, themes. A dark palette has no place in the format: one file per theme, or prose.
6. **Orphan warnings hit exactly our custom names:** border, success, warning, muted, hairline, canvas, accent, danger. Mapping them to Material keys (H4) removes most of them.

---

## H7 · Other uses

**Real:**

| Use | Feasibility |
|---|---|
| **Stress test for `analyze.ts` assumptions** (`utility_h7_calibration.py`) | Done, see below. The most valuable result of the whole exercise |
| Test brands for the generation engine | 711 authored repository groups have primary + background + typography **and** a permissive repo licence (216 dark themes, 200 neutral primaries, 570 with rules). Pick about 30, stratified, fetch each from its own repository under its own licence, convert to `master_brand.json`. 2 h. Finds contrast and dark-theme bugs in the engine's loader |
| Fixtures for the DESIGN.md importer | Already built by prior work (`research/designspecs/import-fixtures.jsonl`, 221 files in 30 strata, linter token counts as oracle). Nothing to add |
| Shape check for our export | Compare an exported file against the vocabulary and level tables (does it use names agents have seen?). 30 min once the exporter exists |
| Rule-topic checklist | From H5. 30 min |

**What the stress test found** (authored, one file per repository group; "wrong" means the assumption fails for that share of real design systems):

| Assumption in `analyze.ts` | Fails for | Consequence |
|---|---|---|
| A brand colour has chroma ≥ 0.035 (`isNeutral`) | **23.6 %** of 3,238 groups: the primary is black or grey | The chromatic path can never name a black primary; the accent becomes "primary" |
| Text is a neutral (same threshold) | **19.6 %** of text colours on light backgrounds have C ≥ 0.035 (dark navy, such as Tailwind slate-900 at C 0.040) | The text colour is treated as a brand colour and can take the `primary` name |
| The page is light (`context: "screen-light"`, background L ≥ 0.9) | **27.2 %** of 3,112 groups have a dark background | No background or text token is found on a dark site. For light themes the thresholds are fine: only 0.9 % of light backgrounds are below L 0.9 and 0.8 % of texts above L 0.62 |
| Neutrals merge below ΔE00 2 | **27.5 %** of 1,790 distinct background/surface pairs are closer than 2 (median 2.6) | The surface is swallowed by the background. 1.2 (already used for declared values) would lose 5.4 % |
| Colours within 25° of hue and ΔE00 < 40 are rivals for one role | **35.5 %** of 580 chromatic primary/secondary pairs are in one hue family | "Which blue is right?" is asked although both are intended. telli is this case (hero blue and medium blue, 0.6° apart) |
| Undeclared families are named primary, accent, secondary by weight | Of files with a primary: 38.6 % have a secondary, 37.5 % an accent or tertiary, 50.2 % neither | Do not force three names. The second colour is "accent" as often as "secondary" |

**Sound good, do not hold up:**

| Idea | Why not |
|---|---|
| Train a role labeller on the dataset | Values alone: 74 % per colour, 34 % for secondary. With names it is a lookup table, not a model |
| Use the 8,772 lint-clean files as "the good ones" | 89 % are Stitch output; clean means "has no components" |
| Sector-specific visual priors | No signal (H2 and prior P5) |
| Suggest a secondary or accent from the primary by colour harmony | Hue relations are spread over all four classes; there is no rule to learn |
| Retrieve similar brands for few-shot prose | Palette neighbours are unrelated products; their rules are about those products (H5) |
| Recommend fonts or pairings by name | The top names are whatever is free and fashionable in AI-generated UIs (Inter, JetBrains Mono, Geist); a brand's typeface is measured or declared, not guessed |
| Tune evidence weights or question thresholds | The dataset has declared tokens only: no usage, no documents, no disagreement between sources |
| Fine-tune a local model on it | Half is one generator's style; and the academic-only licence makes a fine-tuned model the riskiest derivative of all |

---

## Ranked: use the dataset for these 7 things, ignore it for the rest

| # | Use | Effort | Artefact | Ships dataset-derived numbers? |
|---|---|---|---|---|
| 1 | **Fix five assumptions in `analyze.ts`**: neutral primary, navy text, dark theme, surface merge at ΔE00 1.2, same-hue pair is not automatically a rivalry | 2–3 h | code changes + 5 synthetic test palettes | No. The dataset only showed where to look |
| 2 | **Derive the fields we leave `null`**: `text_secondary`, border, surface, on-colours, hover/pressed, `h2`, line-height by size. Status `derived`, never confirmed without a human | 2–3 h | `derive.ts` + about 1 KB of constants (`derive.*.rule` in the draft) | Yes: about 15 constants |
| 3 | **A defaults block instead of generic engine fillers**: radius 8 px, spacing 4/8/16/24/32, body 16 px / 1.5, `ui-monospace`, and **no** invented secondary | 30 min | about 0.5 KB (`defaults_when_nothing_is_measured`) | Yes: about 10 values, all of them common knowledge |
| 4 | **Canonical vocabulary and synonym map** for exporter, importer and A/B wording; `border` → `outline-variant`; ask about "secondary" in plain words | 1 h | about 1 KB (`vocabulary.synonyms`, `to_design_md_key`) | Names only |
| 5 | **Exporter guards**: typography tokens are maps, component keys from the allowed list, contrast check on every pair, no text = background, no extra maps | 1 h | 5 checks in the exporter test | No |
| 6 | **Role plausibility check**: flag a role whose colour falls outside the p10–p90 range, break primary/accent ties by contrast against the background, pre-order A/B options | 2 h | 72-number table (`role_prior_table`) | Yes |
| 7 | **Test brands and rule-topic checklist** | 2 h + 30 min | a refs-only list of about 30 permissively licensed repositories; 12 topics | Refs and topic names only |

Ignore it for: learned role assignment, sector priors, retrieval or few-shot prose, colour suggestions, font suggestions, threshold tuning, fine-tuning.

`priors.draft.json` is 44 KB because it carries the support numbers for every rule. What would actually ship (items 2, 3, 4, 6) is about 3 KB.

## Licence flag for the team

- DesignSpecs is released for **academic use only**. This repo is public and the product is commercial.
- Nothing in this folder copies dataset content: scripts are code, the report and the draft hold counts, quantiles, generic token names and repository references. The parsed cache stays in a scratch folder outside the repo.
- **Open question:** may aggregate statistics derived from an academic-only dataset be embedded in a commercial product? Items 2, 3, 4 and 6 above do that. Items 1 and 5 do not: the dataset only pointed at bugs. Most constants in items 2 and 3 are also reachable without it (WCAG, the 4 px grid, common type scales), so the safe path is to treat the dataset as the reason we looked and to cite public standards for the values.
- Test brands (item 7) must be fetched from their own repositories under their own licences, never taken from the dump.

## Reproduce

```bash
D=Markedown/research/spark/experiments/designspecs; DS=DesignSpecs/dataset; C=<scratch>/cache; O=<scratch>/out
python -I $D/utility_parse.py $DS $C                      # 11 s, writes the cache outside the repo
python -I $D/utility_h1_roles.py $C $O/h1.json            # about 8 min on 20 cores
python -I $D/utility_h2_gapfill.py $DS $C $O/h2.json      # about 3 min
python -I $D/utility_h3_derive.py $C $O/h3.json
python -I $D/utility_h4_vocab.py $C $O/h4.json
python -I $D/utility_h5_retrieval.py $DS $C $O/h5.json <scratch>/notes.txt <master_brand.json> ...
python -I $D/utility_h6_lint.py $DS $C $O/h6.json
python -I $D/utility_h7_calibration.py $DS $C $O/h7.json
python -I $D/utility_build_priors.py $O $D/priors.draft.json
```

Needs Python 3.12 with numpy, scikit-learn, scipy and pyyaml. No model server was called.

**Limits.** Sector and use-case labels are keyword matches. The m3 split is a name-count rule (≥ 20 of 47 roles), not ground truth about who generated a file. Brand-clone collections copied into unrelated repositories are separate repository groups in H2–H5; in H1 they are joined by their (primary, background) pair. Colours given as `oklch()`, `rgb()` or references (about 4 % of colour values) are skipped. The 9-role synonym map is mine; a different map would move the H1 numbers by a few points but not the ranking of the methods.
