# Example set: telli

A real brand as the onboarding example. telli publishes its brand in a Brand Hub (brand.telli.com) and its legal documents in a Trust Center (trust.telli.com). This set reads both, so onboarding has something real to disagree about.

## Use it

1. In `onboarding/.env.local` set `EXAMPLE_SET=telli` and restart `npm run dev`.
2. On the page: Start, then "Try it with telli", then "Use the telli example".

Or run everything from the terminal: `npm run example:local` (writes to `output/`).

## What is in this folder

| Path | What | In the repo? |
|---|---|---|
| `example.json` | The company and the list of sources | yes |
| `output/master_brand.json` | What onboarding produced, in the team contract format | yes |
| `output/brand-file.json` | The full result: evidence rows, scores, questions and answers | yes |
| `output/design-systems/` | One design system per planned document (10 files) and an `index.json` | yes |
| `documents/*.pdf` | telli's Terms of Service and Data Processing Agreement | **no** |

The four web pages are read live each time; nothing of them is stored here.

## The two PDFs are not in the repo

They are telli's own documents. This repo is public, so it holds a link to them, not a copy. To get the full example (three questions instead of one), download them yourself and put them in `documents/` under these names:

| File name | Where |
|---|---|
| `telli-terms-of-service-en.pdf` | https://trust.telli.com/resources → Legal → Terms of Service - EN → View → Download |
| `telli-data-processing-agreement-en.pdf` | https://trust.telli.com/resources → Legal → Data Processing Agreement - EN → View → Download |

Without them the example still runs: the guide reports two sources it could not read and asks one question (the heading typeface) instead of three.

## What onboarding finds (28 Nov 2026, with the PDFs)

- 16 declared colours with their names, a declared type scale, and the mission sentence, all from the Brand Hub.
- Text colour: the Brand Hub declares off black `#252525`; both PDFs use `#000000`.
- Body typeface: the Brand Hub declares ABC Diatype; both PDFs are set in Arial.
- Heading typeface: ABC Diatype and Tiempos Text are both declared (Tiempos for the main headline).
