# What 17,000 DESIGN.md files say about our approach

Counted over the 17,058 different DESIGN.md files in the DesignSpecs dataset (36,906 files before removing copies).
Numbers come from [analyze.py](analyze.py); the full output is in [findings.json](findings.json).

**Limits.** The dataset keeps only files with a valid header and no linter errors, so these are the better files on GitHub.
Topic counts are keyword and heading matches, not a reading of each file. Nothing here tests whether an agent followed a file.

## Five findings, and what each one backs

| # | Finding | What it backs in Markedown |
|---|---|---|
| 1 | **Two thirds of files contradict themselves.** In 66.1 % of files the prose uses a colour that no token declares (median 3 such colours). | A DESIGN.md is declared evidence. On import, a person still confirms, and the prose-versus-token conflicts are ready-made "A or B?" questions. |
| 2 | **Files for the same brand disagree.** For 48 of 59 brands with five or more different files, the files name different `primary` colours. Typically 83 % agree with the most common value. | The name of a role is a hint, not the truth. Values need a source and a count behind them, which is what the brand page shows. |
| 3 | **Defects the linter already sees stay in.** 48.7 % of files carry warnings: tokens nothing uses (39.9 %), no primary colour (21.6 %), a contrast failure (19.3 %), a broken reference (13.8 %). | Exact checks belong in the loop. One file in five ships a colour pair that fails contrast, and the linter reads only the file, never the output. |
| 4 | **Files cover screens, not documents.** 1.3 % mention an invoice, offer or quote, 4.0 % email, 5.9 % slides. 0.9 % have a logo section and 5.7 % a voice or tone section. | Business documents, the logo and tone are open ground: the offer and invoice use case, the logo tool and the tone judge. |
| 5 | **Rules come without examples or a source.** 44.0 % have do's and don'ts, but 0.8 % show a good and a bad example side by side. 20.8 % say where any value comes from and 26.6 % carry a version or date. | Every Markedown rule has a good and a bad example, every value links to its evidence, and every change gets a version. |

Two more, for the "generic output" complaint:

- 46.5 % of files use the full Material 3 role palette (`primary-container`, `surface-container-high` ...), the shape of a generated theme and not of a measured brand.
- Of the files that name a typeface, 26.0 % name Inter.
- 53.3 % of all files in the dataset are a copy of another file; one file appears in 208 repositories.

## Same brand, different files

The `primary` colour each file declares, for brands with many files. "×" is the number of files.

| Brand | Different files | `primary` values |
|---|---|---|
| Notion | 25 | #5645d4 ×18, #0075de ×4, #1e73d8 ×1 |
| Apple | 39 | #0066cc ×31, #0071e3 ×5, #3182f6 ×1 |
| Vercel | 36 | #171717 ×33, #0070f3 ×1, #501cbe ×1 |
| Framer | 21 | #ffffff ×18, #0099ff ×2, #ff7a3d ×1 |
| Cursor | 20 | #f54e00 ×16, #26251e ×1, #ffffff ×1 |
| Zapier | 14 | #ff4f00 ×12, #1e1e1e ×1, #381933 ×1 |
| Airbnb | 26 | #ff385c ×26 |

- Notion: 18 files say purple `#5645d4`, 4 say blue `#0075de`. An agent gets a different brand depending on which file it was handed.
- Vercel, Framer: `primary` is black or white in most files. A role name does not tell you which colour is the brand colour.
- Airbnb: all 26 agree. Agreement here is partly inherited: most of these files are edited copies of the same two collections, so the real spread between independently written files is probably larger.

## How to use this

- **Pitch:** findings 1 and 4 are the two strongest lines. "Two thirds of DESIGN.md files contradict themselves" and "1 in 100 mentions an invoice."
- **Import step:** finding 1 gives the DESIGN.md import its questions without any other source: compare prose colours against tokens. The Zalando and Deutsche Bahn fixtures in `onboarding/fixtures/design-md` can test it.
- **Export step:** findings 3 and 5 are a checklist for the file we write: no orphaned tokens, no broken references, contrast checked, a source and a version on it.
