# Example set: Zalando (the brand-kit run)

A company that has its brand written down. Zalando publishes its brand at brand.zalando.com, with no login. Onboarding reads eight of those pages first, then the corporate site and four documents.

This is one half of a pair. The other half is [`deutsche-bahn`](../deutsche-bahn/), which gets documents only.

## Use it

1. In `onboarding/.env.local` set `EXAMPLE_SET=zalando` and restart `npm run dev`.
2. On the page: Start, then "Try it with zalando", then "Use the zalando example".

Or run everything from the terminal: `npm run example:local` (writes to `output/`).

## What the run reads

**Brand portal, 8 pages (read live):**

| Page | What it should give |
|---|---|
| `identity/colour/colour-primary/` | The declared orange `#FF4C00` |
| `identity/colour/colour-secondary/` | The secondary palette |
| `identity/typography/our-typeface/` | Zalando Sans as the brand typeface |
| `identity/typography/core-expression/` | How the typeface is set |
| `identity/logo-system/word-mark/` | The word mark |
| `identity/logo-system/logo-mechanics/` | Logo rules |
| `brand-writing/brand-writing-our-voice/` | Voice |
| `brand-writing/writing-style-manual/` | Writing rules |

**Then:** `https://corporate.zalando.com/` and the four PDFs marked "in the run" below.

## What the run found (28 Nov 2026)

The last full run: 15 sources, about 10 minutes, with a 20-second pause before each web page.

- **The brand's orange comes out right.** The portal states no colour value as text: every value is inside a picture. Onboarding now counts the flat colours in a brand guide's pictures. On the primary-colour page it measures `#FF4C00`.
- **Five questions:** four were asked and one was parked.
  - primary colour: `#FF4C00` (the guide shows it) or `#FF6900` (the supplier guide and the Q&A handout use it). The guide's colour leads, so the default answer is the right one;
  - heading typeface: Zalando Sans Semi Expanded or ZalandoSans-RegularExtended (one family, spelled two ways);
  - accent colour: `#008848` or `#6AA84F`;
  - secondary colour: `#5B1B00` or `#460408`;
  - parked: text colour, `#000000` or `#1A1A1A`.
- **Body typeface:** Zalando Sans, derived without a question.
- **Rules:** 88 sentences from the portal pages were proposed as rules to confirm.
- **Sources:** all 13 listed sources were read. The guide also found and read three pages on its own after the company step (the corporate front page, the portal's brand-mark page and the 2024 press release on the new brand positioning). The writing style manual was labelled a website, the other portal pages a brand guideline.

**The portal is slow and sometimes refuses.** In four earlier runs that day it answered single pages, or seven in a row, with a blank page that says "no endpoints", or Chrome timed out on it. Onboarding now asks again up to three times and then says it could not read the page. Leave pauses between pages, and do not run the set several times in a row.

## The PDFs are not in the repo

They are Zalando's own documents. This repo is public, so it holds links, not copies. `documents/` is gitignored; download each file and save it under the name below. A missing file is reported and skipped.

| File name in `documents/` | Kind of document | Main typeface | In the run? | Where |
|---|---|---|---|---|
| `zalando-q3-2026-fact-sheet.pdf` | Fact sheet, 1 page | Zalando Sans | yes | corporate.zalando.com → Investor Relations → Q3 2026 |
| `zalando-financial-deep-dive-2026-deck.pdf` | Investor deck, 31 pages | Zalando Sans | yes | corporate.zalando.com → Investor Relations → Financial Deep Dive (12 March 2026) |
| `zalando-coupa-supplier-portal-guide-de.pdf` | Supplier guide: how to send Zalando an invoice, 30 pages | Arial | yes | https://eprocurement.zalando.com/pdf/Coupa_Supplier_Portal_GER.pdf |
| `zalando-partner-program-webinar-qa.pdf` | One-page Q&A handout (2020) | Arial | yes | https://corporate.zalando.com/sites/default/files/media-download/Questions_Webinar1.pdf |
| `zalando-partnering-for-growth-new-brands-deck.pdf` | Sales deck for new brand partners, 34 pages (2019, 32 MB) | Arial | extra | https://corporate.zalando.com/sites/default/files/media-download/Partnering_for_Growth_New_Brands.pdf |
| `zalando-supplier-electronic-training-material-en.pdf` | Supplier training: purchase orders and invoices, 34 pages (2019) | Arial | extra | https://eprocurement.zalando.com/pdf/Zalando-Electronic-Training-Material.pdf |
| `zalando-code-of-conduct-2021.pdf` | Code of Conduct, 58 pages | Helvetica Neue | extra | https://corporate.zalando.com/sites/default/files/media-download/Zalando-SE_Code-of-conduct_2021.pdf |
| `zalando-human-rights-policy-statement-en.pdf` | Policy statement, 6 pages (2026) | Helvetica Neue | extra | https://corporate.zalando.com/sites/default/files/media-download/zalando-se_human-rights-policy-statement_final_en.pdf |
| `zalando-modern-slavery-statement-2026.pdf` | Statement, 8 pages | Helvetica Neue | extra | https://corporate.zalando.com/sites/default/files/media-download/zalando-se_modern-slavery-statement_2026.pdf |
| `zalando-widerrufsbelehrung-2020-07.pdf` | Withdrawal notice sent with every order confirmation, 4 pages | not named in the file | extra | Attachment of a Zalando order confirmation email |

An extra is on disk but not read. To include one, move its entry from `extras` to `sources` in `example.json`.

## What is missing: a Zalando invoice

No real Zalando invoice is in this set.

- **Customer invoices** are not sent by email. The order confirmation is an HTML email; the invoice PDF is only in the customer account under "Meine Bestellungen".
- **Partner invoices** (Zalando Fulfillment Solutions, Zalando Return Solutions) are described, not published. The Partner University explains their layout:
  - https://partner.zalando.com/university/article/zfs-invoice-structure
  - https://partner.zalando.com/university/article/everything-you-need-to-know-about-the-zrs-invoice

To add one, download an invoice from a Zalando account, save it as `documents/private/zalando-rechnung.pdf` and add it to `example.json`.

## To compare the result with

Onboarding does not read these.

- A DESIGN.md for Zalando already exists: `design-md/zalando/DESIGN.md` in the GitHub repository kwakseongjae/oh-my-design, also in our DesignSpecs dataset. A third party measured it from zalando.de on 26.09.2026. It covers the web shop only: orange `#ff4c00`, black pill buttons, ZalandoSans.
- Zalando Sans is open source (SIL Open Font License): https://github.com/zalando/sans and Google Fonts. Output can be set in the real brand typeface.

## Output

`output/` holds the result of that run: `master_brand.json`, `brand-file.json` and one design system per planned document. Every question was answered with option A. The primary colour in it is `#FF4C00`.
