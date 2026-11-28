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
| `documents/` | The five PDFs the example and the demo read: Terms of Service, Data Processing Agreement, Candidate Guide deck, and the booklet in two exports | yes |
| the rest of `documents/` | Everything else downloaded from telli's sites (other legal PDFs, brand assets, page prints); `documents/INDEX.md` lists it with sources | **no**, gitignored |

The four web pages are read live each time; nothing of them is stored here.

## The PDFs and where they come from

They are telli's own documents, committed here (28 Nov 2026) so the example and the demo run from a fresh clone. This repo is public: take them out again if telli asks. The folder is still gitignored, so these five were added with `git add -f`; anything else you put there stays local.

| File in `documents/` | Where it comes from |
|---|---|
| `telli-terms-of-service-en.pdf` | https://trust.telli.com/resources → Legal → Terms of Service - EN → View → Download |
| `telli-data-processing-agreement-en.pdf` | https://trust.telli.com/resources → Legal → Data Processing Agreement - EN → View → Download |
| `linkedin/telli-candidate-guide.pdf` | https://www.linkedin.com/feed/update/urn:li:activity:7531632592652161024/ → the attached document "Candidate Guide - telli" → full screen → Download (needs a LinkedIn sign-in) |
| `booklet/telli-booklet-en.pdf` | https://www.telli.com/booklet → "Get the PDF" (a form) |
| `booklet/telli-booklet-en-images.pdf` | The 16 page images of the online reader on that page, put into one PDF |

The first three are sources in `example.json`. Without them the example still runs: the guide reports the sources it could not read and asks one question (the heading typeface) instead of three.

## What onboarding finds (28 Nov 2026, with the PDFs)

- At the company step the guide already reads telli.com and telli.com/brand-kit, which the web research finds: the brand kit states four values (Hero blue `#004FE1`, Brand black `#252525`, Offwhite `#FCFAF5`, White).
- 16 declared colours with their names, a declared type scale, and the mission sentence, from the Brand Hub.
- Text colour: Brand black `#252525` is declared; the two legal PDFs use `#000000`.
- Body typeface: the Brand Hub declares ABC Diatype; the two legal PDFs are set in Arial.
- Heading typeface: ABC Diatype and Tiempos Text are both declared (Tiempos for the main headline).
- The Candidate Guide (13 slides, 16:9) is labelled a presentation deck and is the example in `design-systems/presentation.json`. It is the one PDF set in the declared typefaces. Four things in it drift: its main text colour measures `#3D3D3D`, and `#A9C6FF`, `#360D5F` and `#AA0642` are not in the declared palette.

## The booklet: a picture-only PDF

`documents/booklet/telli-booklet-en.pdf` (telli's own download) and `telli-booklet-en-images.pdf` have no text layer: every page is a picture. They are not in `example.json`. Try them with `npm run try -- "telli" local-examples/telli/documents/booklet/telli-booklet-en-images.pdf local-examples/telli/documents/booklet/telli-booklet-en.pdf`: the guide labels the first a company brochure, counts background, card and text colour in the pixels (they match Offwhite, White and Brand black, so there is nothing to ask), and counts the second file as the same document.
