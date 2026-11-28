# DesignSpecs census: what is in the 1.1 GB, and how much is junk?

28 Nov 2026. Dataset: DesignSpecs (arXiv 2611.17713), 36,906 `DESIGN.md` files, 15,794 repos, 17,240 unique contents, collected 16–22 Oct 2026.
Scope: raw-material census only. Whether the data *predicts* anything is a sibling report. Prior work in `research/designspecs/` (lint profile, vocab, 150 document specs, import fixtures, sizes, sector priors) is not repeated.

## Verdict

**By file count, 81 % is not what the name suggests.** 53 % of the files are redistributed copies of about 2,750 catalogue and template files (mostly one brand catalogue vendored into ~200 repos), and another 28 % are Google Stitch exports: synthetic themes generated from a prompt, with Material 3 tonal palettes and fonts from a short menu. Neither describes a brand that somebody extracted or designed by hand. By unique content the same two groups are 61 %.

**The usable core is about 6,700 unique non-Stitch files in 6,375 repos that describe the repo's own product.** Of these, 465 pass a strict quality bar (118 "gold", 347 "gold with lint warnings"). Even this core is mostly agent-written from a template (43 % carry one skill's signature), so nothing here is demonstrably hand-made.

**What the core is good for:**
1. an evaluation set of (CSS or Tailwind config in the same repo → declared tokens) for about 1,700 repos, and (live site → tokens) for an estimated 1,500–2,500 more, but only after fetching from GitHub, not from this dataset;
2. a noise benchmark: independent descriptions of the same famous site agree on the exact primary colour only 66 % of the time;
3. a "default detector": a list of the framework and Stitch stock values that should make an extractor suspicious.

**What it is not good for:** learning what real company brands look like, anything about documents, print or slides (roughly 150–180 files), or shipping in a product (70 % of the files come from repos with no licence, and the dataset itself is academic-only).

## Method in one paragraph

Five stdlib+PyYAML scripts (listed at the end) make one pass over `contents.jsonl` and `files.jsonl`. Per unique content they parse the YAML front matter, convert colours (hex, rgb, hsl, oklch) to sRGB, pick a primary colour (`primary`, else `brand`/`accent` variants), read fonts, radius, components and headings, count prose words and Do's-and-Don'ts bullets, and build a bottom-64 sketch of 4-word prose shingles. Files are then joined to repos. Every heuristic was sample-checked by eye; the precision seen is stated in each section. All colour distances are CIEDE2000.

## Q1. Provenance: generators and templates versus own work

### Classes (mutually exclusive, first match wins)

| Class | Rule | Files | Share | Unique | Repos |
|---|---|---|---|---|---|
| A. Third-party brand catalogue | brand in parent directory, in `name`/H1, or generic catalogue H1/name pattern | 13,589 | 36.8 % | 1,766 | 1,660 |
| B. Template copied across repos | same content, or same near-duplicate lineage, in ≥ 3 repos | 5,595 | 15.2 % | 562 | 777 |
| C. Gallery / template collection | repo with ≥ 6 files and ≥ 6 names, in a catalogue path or ≥ 20 files | 438 | 1.2 % | 422 | 21 |
| D. Stitch / Material 3 export | Stitch's 7-heading skeleton with ≥ 28 M3 colour roles, or ≥ 28 M3 roles, or `stitch` in path | 10,457 | 28.3 % | 7,830 | 7,115 |
| E. Spec section order, own project | H2s start Overview, Colors, Typography | 4,931 | 13.4 % | 4,822 | 4,676 |
| F. Custom structure, own project | everything else | 1,896 | 5.1 % | 1,844 | 1,737 |

A+B+C = 19,622 files (53.2 %). D = 28.3 %. E+F = 6,827 files (18.5 %).

**Precision seen (20 random files per class):** A 20/20, B 20/20, C 18/20 (2 were a repo's own multi-theme system), D 20/20, E 18/20 (2 were template collections under the size threshold), F 20/20 own project, but 5 of those 20 came from yet another generator (a planning-artefact tool that reuses the Stitch skeleton without M3 colours).

### Generator fingerprints (unique contents, n = 17,240)

| Fingerprint | Unique contents |
|---|---|
| Exact Stitch skeleton (Brand & Style, Colors, Typography, Layout & Spacing, Elevation & Depth, Shapes, Components) | 7,615 (44.2 %) |
| ≥ 28 Material 3 colour roles | 7,818 (45.3 %) |
| One identical set of 47 colour keys | 6,407 (37.2 %) |
| A skill template signed by a "Creative North Star" line under an H1 "Design System: …" | 2,905 (16.9 %); 53.5 % of class E |
| Text says "generated/extracted by…" | 559 (3.2 %) |
| Text mentions Stitch by name | 288 (1.7 %) |

Only 1.7 % of files name Stitch, so text search finds almost none of it; the structure finds 45 %.

Putting the classes and the skill template together:

| Signature | Unique | Share |
|---|---|---|
| Brand catalogue, copied template, or gallery | 2,750 | 16.0 % |
| Stitch / Material 3 export | 7,830 | 45.4 % |
| Skill template ("Creative North Star") | 2,870 | 16.6 % |
| Spec section order, no known template | 2,243 | 13.0 % |
| Custom structure, no known template | 1,547 | 9.0 % |

**78 % of unique contents (and 89.4 % of files) carry a known generator or redistribution signature.** The remaining 22 % (3,790 unique, 3,917 files) is an upper bound for "hand-written", not an estimate: there is no reliable detector, the format was six months old at collection, and the eyeballed samples read as agent-written throughout.

### Other signals

- **Concentration.** 231 repos (1.5 %) with more than 20 files hold 16,078 files (43.6 %). The largest repo has 1,045 files.
- **Copies.** 16,450 files (44.6 %) have content that sits in 3 or more repos. 58 brands have 150 or more files each, which is one upstream catalogue vendored into skills folders (`.claude/skills/`, `.agents/skills/`, `skills/design/`).
- **Dates.** The format was open-sourced on 21 April 2026. 91 % of repos were created in 2026: 196 in January, 1,013 in April, then 2,100–2,340 per month from May to September. There is one step in May and no later burst.
- **Root-level files.** 7,476 files (20.3 %) are a root `DESIGN.md`; 13,692 repos (86.7 %) hold exactly one file.

### How many independent design systems?

| Step | Count |
|---|---|
| Files | 36,906 |
| Unique SHA-256 | 17,240 |
| Near-duplicate lineages (Jaccard ≥ 0.8 on prose shingles) | 16,128 |
| Lineages (Jaccard ≥ 0.5, plus identical name and palette) | 15,737 |
| Lineages describing the repo's own project (D+E+F) | 14,282 in 13,443 repos |
| … repos with only Stitch exports | 7,068 |
| … repos with ≥ 1 non-Stitch file | **6,375** |
| … of those, without the skill template | 3,558 |
| … of those, with a distinct chromatic primary and a named non-default font | 1,390 (879 without the skill template) |
| Third-party brand lineages | 1,034 (126 brands on our list; two large catalogues add roughly 600–700 lesser-known ones) |

**Estimate: about 6,400 independent, non-Stitch design systems for real projects**, bracketed by 13,400 (counting every Stitch theme as a design system) and 1,400 (requiring visible brand signal). Near-duplicate pairs checked by eye: 20/20 were the same system (one pair shared a template with different brand colours).

## Q2. Brand clones and how well they agree

**Count.** Class A holds 13,589 files (36.8 %), 1,766 unique contents. By evidence tier on our 126-brand list: 12,115 files by directory (875 unique), 385 by name (309 unique). Another 254 unique files say "inspired by <brand>" for their own product; these were excluded (by eye only about half are real). Precision seen: directory tier 22/22, name tier 22/22 (2 were copies with colours changed for another product).

**Top brands by files** (files / repos / unique / lineages): BMW 404 / 212 / 27 / 5 (two sub-brands merged), Claude 338 / 307 / 42 / 9, Apple 325 / 311 / 36 / 8, Notion 281 / 269 / 37 / 9, Linear 274 / 259 / 42 / 12, Vercel 271 / 260 / 43 / 11, Airbnb 241 / 230 / 28 / 7, Cursor 229 / 219 / 22 / 6, Cohere 226 / 213 / 20 / 6, Framer 224 / 215 / 22 / 6, Figma 217 / 208 / 20 / 7, Stripe 215 / 204 / 20 / 11. Another 46 brands sit at 150–210 files each, because they ship in the same catalogue; 60 brands on our list have fewer than 10 files.

**The catch:** for each brand about 95 % of files are copies of one catalogue file (Linear: 261 of 274 files are one lineage). "Hundreds of independent descriptions" is really 5–12.

**Agreement across lineages** (one representative per lineage, the most-copied version):

| Brand | Lineages | Primary values (count) | Modal, exact | Modal colour anywhere in palette (ΔE ≤ 3) | Font agreement | `rounded.md` range (px) | Colours min–max |
|---|---|---|---|---|---|---|---|
| Linear | 12 | #5e6ad2 (9), #6e78d5, #f7f8f8, #08090a | 75 % | 92 % | 90 % | 4–8 | 9–34 |
| Vercel | 11 | #171717 (9), #0070f3, #000000 | 82 % | 100 % | 90 % | 6–12 | 7–166 |
| Stripe | 11 | #533afd (6), #635bff (3), #061b31, #5e45cd | 55 % | 64 % | 100 % | 4–10 | 7–36 |
| Claude | 9 | #141413 (4), #cc785c (2), #d97757 (2), #c96442 | 44 % | 89 % | 71 % | 8–12 | 4–25 |
| Notion | 9 | #0075de (5), #000000 (2), #5645d4, #455dd3 | 56 % | 67 % | 43 % | 4–8 | 6–47 |
| Apple | 8 | #0071e3 (6), #0066cc, #000000 | 75 % | 88 % | 100 % | 8–12 | 10–21 |
| Spotify | 8 | #1ed760 (5), #1db954 (2), #ffffff | 62 % | 75 % | 33 % | 6–500 | 5–23 |
| ElevenLabs | 8 | #000000 (5), #111111, #292524 | 71 % | 88 % | 80 % | 8–12 | 7–27 |
| Runway | 7 | #ffffff (3), three near-blacks | 50 % | 100 % | 80 % | 4–8 | 7–23 |
| Uber | 7 | #000000 (7) | 100 % | 100 % | 100 % | 8–16 | 8–23 |
| Figma | 7 | #000000 (3), #4d49fc (3), #0d99ff | 43 % | 86 % | 83 % | 6–12 | 6–25 |
| Airbnb | 7 | #ff385c (7) | 100 % | 100 % | 67 % | 8–14 | 8–23 |

Font agreement compares normalised family names (variable/display/text suffixes and spacing removed).

**What this says about extraction noise in the wild:**
- **Exact primary agreement is 66 %** (80 of 121 lineages over the 15 most-described brands).
- **The main error is role assignment, not colour measurement.** The modal colour is somewhere in the palette in a median 89 % of lineages, but files disagree on whether "primary" means the ink/neutral or the accent (Claude, Figma, Framer, Notion and Shopify all split this way).
- **Real brands have several valid answers.** Stripe's two purples (ΔE 8.1) and Claude's three terracottas come from different pages or eras of the same site.
- **Radius is loose.** `rounded.md` spans a factor of 1.5–2 within most brands; the modal value is shared by 33–83 % of lineages.
- **Palette size is arbitrary.** The number of colours varies 3–5× within a brand (Vercel 7–166).

Caveats: 6–12 lineages per brand is a small sample, and lineages are not guaranteed independent (some are probably rewrites of the catalogue file and inherit its hex), so agreement is overstated rather than understated.

## Q3. Default-ness: how much real brand signal?

Primary colour class per unique content. "Exact default" is an exact hex match against 406 chromatic framework colours (Tailwind v3 and v4, Material 3 baseline, Material 2/MUI, Bootstrap, iOS, Ant, Primer). "Stock Stitch" is a primary hex shared by Stitch-type files in ≥ 10 different repos (105 such values).

| Primary colour | All (17,240) | Stitch exports (7,830) | Non-Stitch own (6,666) | Brand catalogue (1,766) |
|---|---|---|---|---|
| Distinct chromatic | 46.4 % | 45.1 % | 44.1 % | 59.3 % |
| Stock Stitch tonal | 17.3 % | 37.9 % | – | – |
| No primary token | 13.4 % | 0.1 % | 30.6 % | 4.0 % |
| Neutral / near-black | 7.8 % | 3.7 % | 9.5 % | 16.7 % |
| Pure black or white | 7.1 % | 10.9 % | 1.5 % | 12.5 % |
| Exact framework default | 5.6 % | 1.4 % | 11.1 % | 2.1 % |
| Near default (ΔE ≤ 1) | 2.4 % | 0.9 % | 3.2 % | 5.4 % |

| Main font | All | Stitch | Non-Stitch own |
|---|---|---|---|
| Inter | 24.6 % | 34.5 % | 16.8 % |
| System stack | 8.8 % | 0.7 % | 19.1 % |
| Geist | 5.7 % | 6.6 % | 5.9 % |
| No font token | 8.9 % | 0.4 % | 11.6 % |
| Other named font | 51.6 % | 57.6 % | 45.7 % |
| Top-10 fonts' share | 55.9 % | 77.8 % | 46.1 % |
| Distinct fonts | 982 | 146 | 747 |

- **Non-Stitch own files:** 11.1 % have an exact framework default as primary (Tailwind blue 199 files, indigo 93, teal 56, violet 55, sky 46, emerald 45). In 21.4 % of the files with ≥ 3 chromatic colours, at least half of those colours are exact framework defaults. 42 % use Inter, Geist or a system stack.
- **Stitch files:** almost never a Tailwind hex, because Stitch outputs M3 tonal values derived from a seed. The defaults hide behind the transform: 38 % use a stock tonal primary (the four most common non-neutral values appear in 255, 179, 164 and 137 repos), 78 % use one of ten fonts, and 8.8 % have a 47-colour palette identical to a file in another repo. The "distinct chromatic" 45 % here is still a derived tone, not a brand hex.
- **Brand signal** (distinct chromatic primary and a named non-default font): **21.1 % of non-Stitch own files**, 26.6 % of everything.
- **Null check.** A random sRGB colour lands within ΔE ≤ 2 of some default 11.8 % of the time and within ΔE ≤ 1 2.5 % of the time. So only exact matches count as evidence; the "near" row is at chance level and is shown for completeness.

## Q4. Can we get the real artefact the DESIGN.md describes?

The schema has **no `homepage` field**. From the dataset alone:

| Signal (own-project repos) | All own (13,443) | Non-Stitch own (6,375) |
|---|---|---|
| Repo named `*.github.io` | 118 (0.9 %) | 79 (1.2 %) |
| Deploy-host URL in repo description | 7 | 5 |
| Site URL in DESIGN.md front matter (`source_url`, `website`, …) | 34 (0.3 %) | 31 (0.5 %) |
| Deploy-host URL in DESIGN.md body | 21 | 21 |
| **Any strong live-site pointer** | **177 (1.3 %)** | **133 (2.1 %)** |
| Other non-asset URL in body (weak) | 300 (2.2 %) | 284 (4.5 %) |
| Repo has a stylesheet language (CSS/SCSS/Less) | 10,787 (80.2 %) | 5,361 (84.1 %) |
| DESIGN.md names a CSS or Tailwind config file | 1,811 (13.5 %) | 1,746 (27.4 %) |
| **Both of the above** | **1,757 (13.1 %)** | **1,694 (26.6 %)** |
| Figma URL in DESIGN.md | 23 | 21 |

Checks outside the dataset (small samples):
- **Liveness:** 37 of 40 sampled strong URLs returned HTTP 200.
- **GitHub `homepage` field** (queried for 100 random own-project repos): of 60 non-Stitch repos, 8 were gone or private five weeks after collection; of the 52 left, 14 (27 %, 95 % CI about 17–40 %) had a homepage and 21 (40 %) had a homepage or GitHub Pages. Of 40 Stitch-only repos, 7 (18 %) had a homepage and 11 (28 %) either. 16 of the 21 homepage URLs returned 200.

**So:**
- **(CSS → tokens) pairs:** about 1,700 non-Stitch repos where the file itself points at the stylesheet, up to 5,400 if we search the repo. This is the realistic eval route.
- **(site → tokens) pairs:** about 130 from the dataset; an estimated 1,500 (range 950–2,200) more among non-Stitch repos after one GitHub API call per repo, of which roughly three quarters respond.
- **Famous brands:** the live site is known for all 126, with 5–12 independent descriptions each. This is the cleanest (site → expected tokens) set, and Q2 gives its noise floor.
- **Direction caveat.** In many repos the DESIGN.md was written before or together with the CSS (and for Stitch it was the generator's output). The pair then tests "can we reproduce what was declared", not "what a designer would extract".

## Q5. Quality tiers

Six content criteria, one point each, scored on unique contents. Clones, templates and cross-repo duplicates are excluded first.

| Criterion | Rule | Pass rate among originals (14,492) |
|---|---|---|
| Lint-clean | 0 linter warnings | 59.3 % |
| Prose rationale | ≥ 400 prose words and ≥ 5 reason words (because, never, instead of, …) | 53.3 % |
| Do's and Don'ts | section with ≥ 4 bullets | 35.5 % |
| Non-default palette | primary is "distinct chromatic" and ≥ 2 chromatic colours | 43.6 % |
| Components | ≥ 3 component entries | 33.9 % |
| Typography | ≥ 3 levels with ≥ 3 distinct sizes | 87.4 % |
| (reported, not scored) Stars ≥ 3 | | 6.8 % |

Lint-clean and components pull against each other: orphaned-token and contrast warnings fire as soon as components exist, and only 516 originals (3.6 %) are lint-clean with ≥ 3 components. Hence a second gold tier that allows only those two warning types.

| Tier | Rule | Unique | Files |
|---|---|---|---|
| **Gold** | original, 6 of 6 | **118** (0.7 %) | 123 |
| **Gold, relaxed lint** | original, 5 of 5 non-lint, only orphaned-token/contrast warnings | **347** (2.0 %) | 369 |
| Silver | original, 4–5 of 6 | 4,945 (28.7 %) | 5,590 |
| Bronze | original, 2–3 of 6 | 8,250 (47.9 %) | 10,334 |
| Thin | original, 0–1 of 6 | 832 (4.8 %) | 870 |
| Excluded | clone, template or cross-repo duplicate | 2,748 (15.9 %) | 19,620 (53.2 %) |

- **Gold (118, in 117 repos):** 2 are Stitch-type, 8 carry the skill template, 96 are a root-level file, 107 repos have stylesheets, 35 name a CSS file, median 16 KB. Only 20 sit in repos with ≥ 3 stars and 4 with ≥ 50.
- **Gold, relaxed (347):** 38 % carry the skill template; 56 with ≥ 3 stars.
- **Silver is not a quality mark:** 38 % of it is Stitch exports that pass on prose, typography and lint.
- **Precision seen:** 30 gold and gold-relaxed files read by eye were all substantial, product-specific systems with rules and reasons. The Do's-and-Don'ts detector was right on 10/10 positives and missed 6 of 400 negatives that keep rules under another heading.

**Ten gold examples** (permissive licence, references only):

| Repo | Path | Commit | Licence | Stars |
|---|---|---|---|---|
| `s4wave/spacewave` | `DESIGN.md` | `4e43ab3eb488dc8cc01d09fbac7763b7d064c050` | Apache-2.0 | 589 |
| `marcusquinn/aidevops` | `DESIGN.md` | `11ca39e8c2887133f0bcef6771f35f22ed00f92c` | MIT | 410 |
| `IgorWarzocha/howcode` | `DESIGN.md` | `194c132800f4d7b270215434f850c412735bbe89` | MIT | 369 |
| `epam/miew` | `DESIGN.md` | `0b242a1649aaf79a7ae355f1b2410f162752376f` | MIT | 158 |
| `Illospace/illospace` | `DESIGN.md` | `8114c9eb22780f0e12fdcc3afb2283afd4081f5d` | Apache-2.0 | 17 |
| `missingstudio/eva` | `docs/design.md` | `bf489004917f423cbd7135a9954b5326533389a6` | MIT | 16 |
| `moretea-labs/forge` | `DESIGN.md` | `68ba15b28bd352a17a379bb94ba553f36fc83a98` | MIT | 13 |
| `SepineTam/nber-cli` | `DESIGN.md` | `521fefc58e7c8b4b3b57127481f3c3ddf0e1a52c` | Apache-2.0 | 9 |
| `hyfdev/musubi` | `.agents/docs/DESIGN.md` | `0694e1d661ff565f9273d749641e5d1235c1950d` | MIT | 8 |
| `geobtaa/api` | `DESIGN.md` | `b0028e7f24c4586d6fb1927dded80d35e6e32769` | MIT | 3 |

## Q6. Licensing reality

I am not a lawyer; this is a factual summary, not advice.

| Repo licence | Gold (118) | Gold relaxed (347) | All unique (17,240) |
|---|---|---|---|
| None | 69 (58 %) | 217 (63 %) | 12,070 (70.0 %) |
| Permissive | 40 (34 %): MIT 25, Apache-2.0 15 | 93 (27 %): MIT 69, Apache-2.0 18, other 6 | 4,196 (24.3 %) |
| Copyleft (AGPL/GPL) | 2 | 21 | 403 (2.3 %) |
| NOASSERTION (custom) | 7 | 16 | 571 (3.3 %) |

- **Two layers apply.** The dataset README says it "can only be used for academic purpose" and that contents keep their source licences. The dataset directory has no licence file beyond that sentence.
- **No licence means no reuse right.** For 70 % of the contents (and 62 % of the gold tiers) the author granted nothing beyond what GitHub's terms allow (viewing and forking on GitHub).
- **For a hackathon product this means in practice:**
  - Do not put dataset contents, or derived files that contain them, into the public repo or the product. This report and the scripts hold only counts and references.
  - Aggregate numbers used as research are the least risky use, but a commercial product feature built on them is outside "academic purpose" on a plain reading. If priors from this data are to ship, ask the authors.
  - For fixtures and eval files, take the 133 permissively licensed gold-tier files from their own repos at the pinned commit, and keep the MIT/Apache notices. Do not copy them out of the dataset.
  - A permissive repo licence covers the text of a brand-catalogue file, not the third party's trade marks or brand assets it describes.

## Q7. Documents, print and slides

- **Prior number:** 150 document specs in 92 families (`research/designspecs/doc-types.md`, LLM-labelled).
- **Independent recount:** a regex on `name`, `description` and H1, or a `canvas`/`page`/`print` key in the front matter, hits 447 unique contents in 333 lineages (report/PDF/print 204, slides 105, print collateral 84, invoice/quote 29, résumé 26, email 3; 77 with a page or canvas key). By eye 10 of 25 were real document specs, the rest web UIs using print as a metaphor. That gives roughly **180 real ones, consistent with the prior 150**.
- **Quality and rights:** of the 447 hits, 170 are clones or templates, 8 are gold, 12 gold-relaxed, and 92 are originals under a permissive licence (before the 40 % precision).
- **Enough for:** mining structure patterns (already done in `doc-types.md`) and a handful of import or eval fixtures, mainly slides.
- **Not enough for:** any statistic per document type, any sector prior, or anything about invoices and offers (8 families, none permissively licensed). About 1 % of the corpus concerns our actual output media.

## What to do with it

1. **Deduplicate before any statistic.** Weight by lineage or repo, never by file; otherwise one catalogue is a third of the data.
2. **Treat Stitch exports as a separate population.** Their palettes are derived tones and their fonts come from a menu. They show what a generic AI theme looks like, which is useful as a negative reference.
3. **Ship a default detector.** If the onboarding extractor returns an exact Tailwind/Material/Bootstrap hex, a stock Stitch tone, or Inter/Geist/system as the only font, flag it as "probably a framework default, not the brand". 11 % of real non-Stitch files have exactly this.
4. **Use the brand catalogue as the noise benchmark.** Run the extractor on the 12 sites in the Q2 table and compare against the lineage spread: matching the modal primary is the bar, and 66 % is what the wild achieves.
5. **Build the eval set from GitHub, not from the dataset:** the 133 permissive gold files plus the ~1,700 repos whose DESIGN.md names its stylesheet.

## Limitations

- **No hand-written detector.** Classes describe structure and redistribution. "No known template" is an upper bound for human authorship, and the samples suggest the true share is small.
- **Class rules are heuristics.** Precision by eye was 18–20 of 20 per class on 20-file samples, so each class share carries roughly ±10 points of uncertainty at worst. Recall was not measured. Class A misses brands outside the 126-name list unless their repo is a recognised catalogue; class C and E contain some of them.
- **Stitch attribution is structural.** A 47-role Material 3 palette could come from Material Theme Builder or an imitation. Files with the Stitch skeleton but custom colours (225 unique) are in F unless `stitch` is in the path.
- **Primary colour depends on a token named primary, brand or accent.** 13.4 % of files have none and are counted as such, not as defaults. Legitimately black or neutral brands fail the "non-default palette" criterion, so gold is biased towards colourful brands.
- **Brand agreement rests on 6–12 lineages per brand** and one representative per lineage; lineage independence is assumed, not shown.
- **Near-duplicate clustering** uses a sketch estimate of Jaccard; files with fewer than 8 prose words (70) are only merged by identical name and palette. Recall was not measured.
- **Homepage and liveness figures come from samples of 40–100** on one day; confidence intervals are wide. 8 % of sampled repos had already disappeared.
- **Stars and licences are repo-level** and say nothing certain about the DESIGN.md itself; a vendored file inherits the host repo's licence field, not its origin's.
- **The document recount** is a regex with 40 % precision on a 25-file sample; the prior labelled count is the better number.

## Reproduce

Scripts (code only) are in `research/spark/experiments/designspecs/`. All derived data stays in a scratch directory outside the repo.

```bash
D=research/spark/experiments/designspecs; DS=/path/to/DesignSpecs/dataset; S=/path/to/scratch
python -I $D/01_features.py $DS $S [tailwindcss/dist/colors.js]   # per-content features, slim file index (~70 s)
python -I $D/02_cluster.py  $S                                     # near-duplicate lineages (~5 s)
python -I $D/04_brands.py   $DS $S                                 # Q2: brand hits and agreement (~2.5 min)
python -I $D/03_census.py   $DS $S [tailwindcss/dist/colors.js]   # Q1, Q3–Q7 (~15 s); run after 04
python -I $D/05_link_sample.py $DS $S                              # Q4 network samples (needs curl and gh)
```

`dslib.py` holds the shared parsing, colour conversion, CIEDE2000 and the framework default palettes. Python 3.12 with PyYAML.
