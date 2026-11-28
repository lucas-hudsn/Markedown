# telli reference documents

Downloaded 28 Nov 2026 from telli's public sites. These are telli's own files. The folder is gitignored; only this index and five PDFs are in the repo (the English Terms of Service and Data Processing Agreement, `linkedin/telli-candidate-guide.pdf`, and the two English booklet PDFs). Everything else listed here is local: get it from the source given.

## Legal and compliance PDFs (original files)

Source: https://trust.telli.com/resources → Bulk download.

| File | Original name |
|---|---|
| `telli-terms-of-service-en.pdf` | Terms of Service - EN.pdf |
| `telli-terms-of-service-de.pdf` | Terms of Service - DE.pdf |
| `telli-data-processing-agreement-en.pdf` | 2026-09-30_telli_EN-DPA.pdf |
| `telli-data-processing-agreement-de.pdf` | 2026-09-30_telli_DE-AVV.pdf |
| `telli-dora-addendum-de-en.pdf` | DORA-Addendum (DE:EN).pdf |
| `telli-subprocessor-list-2026-11-03.pdf` | Subprocessor List 03.11.26.pdf |

## Booklet "This is telli" (`booklet/`)

Source: https://www.telli.com/booklet (the online reader).

- `pages-en/`, `pages-de/`, `pages-es/`, `pages-fr/`: the 16 page images per language, 1278 × 1818 px, as served by the reader.
- `telli-booklet-<lang>-images.pdf`: those 16 images put into one PDF. Image-only: no text layer and no embedded fonts, so font and colour measurements from it are not meaningful.
- `telli-booklet-en.pdf`: the official English PDF from the form on that page (16 pages, A5, 7.4 MB). It is image-only as well: telli renders it with headless Chrome from the same page images, so it has no text layer and no fonts either. The booklet text is in `web-pages/telli-com--booklet.pdf`.

## Brand assets

- `brand-kit/`: the five archives from https://www.telli.com/brand-kit (`/downloads/*.zip`), unextracted.
- `brand-hub/`: every file linked on https://brand.telli.com (logos, favicons, illustrations, backgrounds, patterns, LinkedIn banner, `telli-brand-kit.zip`), same folder layout as under `/brand/` on the site.

## Developer docs (`docs/`)

- `telli-docs-llms.txt`: index, from https://docs.telli.com/llms.txt
- `telli-docs-llms-full.txt`: the full documentation as one text file, from https://docs.telli.com/llms-full.txt

## Web pages printed to PDF (`web-pages/`)

Printed with headless Chrome, so they are snapshots, not telli's own PDFs. Fonts and text are real. Pages from www.telli.com carry the cookie banner on the first page, and images that load on scroll can be missing.

File name → page: `telli-com--customers-sky.pdf` is https://www.telli.com/customers/sky, `brand-telli-com--colors.pdf` is https://brand.telli.com/colors, `trust-telli-com--faq.pdf` is https://trust.telli.com/faq.

| File | MB |
|---|---|
| `brand-telli-com--assets.pdf` | 6.2 |
| `brand-telli-com--colors.pdf` | .1 |
| `brand-telli-com--home.pdf` | 1.8 |
| `brand-telli-com--logos.pdf` | .2 |
| `brand-telli-com--patterns.pdf` | .1 |
| `brand-telli-com--story.pdf` | 1.0 |
| `brand-telli-com--typography.pdf` | .1 |
| `telli-com--articles-ai-can-make-your-company-more-human.pdf` | 4.4 |
| `telli-com--articles-introducing-eu-hosting.pdf` | 1.4 |
| `telli-com--articles-introducing-telli-duo-agents.pdf` | 1.3 |
| `telli-com--articles-introducing-telli-voices.pdf` | 1.3 |
| `telli-com--articles-introducing-the-telli-prompt-editor.pdf` | 1.3 |
| `telli-com--articles-personal-agents-are-here.pdf` | 4.8 |
| `telli-com--articles-telli-joins-aeerc.pdf` | 8.2 |
| `telli-com--articles-telli-opens-an-office-in-france.pdf` | 3.9 |
| `telli-com--articles-telli-raises-seed-round-to-build-ai-customer-operations.pdf` | 6.1 |
| `telli-com--booklet.pdf` | 4.1 |
| `telli-com--brand-kit.pdf` | .5 |
| `telli-com--careers.pdf` | 12.0 |
| `telli-com--customers-1komma5.pdf` | 12.6 |
| `telli-com--customers-bark.pdf` | 12.6 |
| `telli-com--customers-enerix.pdf` | 12.8 |
| `telli-com--customers-engel-volkers-liquidhome.pdf` | 13.5 |
| `telli-com--customers-enpal.pdf` | 10.3 |
| `telli-com--customers-homeday.pdf` | 12.5 |
| `telli-com--customers-kitchenadvisor.pdf` | 10.9 |
| `telli-com--customers-liftstar.pdf` | 13.6 |
| `telli-com--customers-mcmakler.pdf` | 10.6 |
| `telli-com--customers-schottler-simon.pdf` | 14.8 |
| `telli-com--customers-sky.pdf` | 19.7 |
| `telli-com--customers-umzugspreisvergleich.pdf` | 13.4 |
| `telli-com--customers-whiskey-tango-foxtrot.pdf` | 12.0 |
| `telli-com--customers-zenjob.pdf` | 11.3 |
| `telli-com--customers.pdf` | 49.7 |
| `telli-com--data-privacy.pdf` | .6 |
| `telli-com--home.pdf` | 6.0 |
| `telli-com--imprint.pdf` | .2 |
| `telli-com--partnerships.pdf` | 12.9 |
| `telli-com--pricing.pdf` | 5.3 |
| `telli-com--principles.pdf` | 1.2 |
| `telli-com--security.pdf` | 5.2 |
| `trust-telli-com--controls.pdf` | 1.6 |
| `trust-telli-com--faq.pdf` | 1.5 |
| `trust-telli-com--resources.pdf` | 1.5 |

## Slide deck from LinkedIn (`linkedin/`)

- `telli-candidate-guide.pdf`: "Candidate Guide - telli" (Founding Enterprise BDR · France, November 2026), a 13-slide 16:9 deck (1440 × 810 pt, 10 MB). Attached to a public LinkedIn post by telli's Country Manager France: https://www.linkedin.com/feed/update/urn:li:activity:7531632592652161024/
- The only telli file here that is a real slide deck with real text: it embeds ABC Diatype (Regular, Medium, Bold) and Tiempos Text, and its text colours include `#252525`, `#FCFAF5` and `#004FE1`.

## Not here

- SOC 2 Type II report: access must be requested at https://trust.telli.com.
- AI Operations Playbook (https://www.telli.com/playbook) and the official booklet PDF: both behind a contact form with marketing consent.
- Trust Center overview and subprocessors pages: the print came out empty; the subprocessor list PDF above covers the second.
- Product, solutions, use-case and comparison pages of www.telli.com (about 70 marketing pages) were not printed.
- Invoices, pitch deck, annual accounts: none are public.
