# Example set: Deutsche Bahn (the documents-only run)

A company with no brand guide to hand over. Onboarding gets 14 real Deutsche Bahn (DB) documents and no web page: invoices, tickets, a voucher, forms, price lists and decks from 2015 to 2026.

DB does have a brand portal, the DB Marketingportal. This set holds it back as the answer key.

This is one half of a pair. The other half is [`zalando`](../zalando/), which starts from a public brand portal.

## Use it

1. In `onboarding/.env.local` set `EXAMPLE_SET=deutsche-bahn` and `READ_COMPANY_WEB=0`, and restart `npm run dev`. Without the second setting the guide reads DB's website and brand pages on its own.
2. On the page: Start, then "Try it with deutsche-bahn", then "Use the deutsche-bahn example".

Or run everything from the terminal: `npm run example:local` (writes to `output/`).

The company website in `example.json` is used only to look up what the company does. Its styles are not measured.

## Then reveal the brand portal

When the documents-only result is on screen, paste these links into the page:

- https://marketingportal.extranet.deutschebahn.com/marketingportal-en/Brand-Codes/Colours
- https://marketingportal.extranet.deutschebahn.com/marketingportal-en/Brand-Codes/Typography
- https://marketingportal.extranet.deutschebahn.com/marketingportal-en/Brand-Codes/Logo

The portal declares the red `#EC0016` and the typeface DB Neo. Compare them with what the documents alone produced.

## What the run found (28 Nov 2026)

Three runs through a separate server instance with `READ_COMPANY_WEB=0`, under 60 seconds each.

- **All 14 files are kept.** In the first two runs the 2023 BahnCard invoice was taken for a second copy of the 2015 invoice and dropped: two different invoices on a similar, mostly white letter page. The check now compares the text when both files have a text layer, and the third run kept both. Questions and values did not change.
- **Four questions, not many:** three were asked and one was parked.
  - primary colour: `#FBD9C9` (a pale pink on two pages of one file) or `#ED1C24` (a red in 8 files);
  - body typeface: DB Sans or DB Neo Sans;
  - text colour: `#231F20` or `#000000`;
  - parked: an extra colour, `#0069B4` or `#2222FF`.
- **Typefaces:** 14 names were measured across the files. Only DB Sans against DB Neo Sans became a question.
- **The portal red is in the documents.** `#EC0016` was measured in three files (the 2026 ticket and both decks). The red seen in the most files is `#ED1C24` (five).
- **Labels:** invoice, tariff sheet, presentation deck and company brochure were recognised. Tickets, forms, the voucher and the terms were labelled "something else": the company was filed under rail freight service, and its plan has no ticket or form.
- **Web research** found one Marketingportal page as a brand page. It was not read, because `READ_COMPANY_WEB=0`. A server without that setting reads it, and the run is then no longer documents-only.

## The PDFs are not in the repo

`documents/` is gitignored. This repo is public, so it holds links, not copies. DB's investor-relations imprint also forbids copying and publishing its files. A missing file is reported and skipped.

### Redacted customer documents

These five are one customer's own documents, taken from the emails DB sent. Name, address, invoice, card, order and reservation numbers, the barcodes and the personalised watermarks are removed from the files, not just covered. Layout, fonts, colours, prices and VAT lines are unchanged. The tickets still show route and travel date.

| File name in `documents/` | Kind of document | Main typeface | Sender, date |
|---|---|---|---|
| `db-bahncard-rechnung-2023-04-redacted.pdf` | Invoice, 2 pages | Droid Sans | DB Fernverkehr AG, BahnCard-Service, 22.04.2023 |
| `db-bahncard-rechnung-2015-10-redacted.pdf` | Invoice, 2 pages, older letterhead with the "DB BAHN" logo | DB Office | DB Fernverkehr AG, BahnCard-Service, 16.10.2015 |
| `db-online-ticket-2026-09-redacted.pdf` | Online ticket, 2 pages | Helvetica | DB Fernverkehr AG, 16.09.2026 |
| `db-online-ticket-2015-11-redacted.pdf` | Online ticket with price and VAT table, older layout, 2 pages | Helvetica | DB Vertrieb GmbH, 01.11.2015 |
| `db-geschenkgutschein-2018-12-redacted.pdf` | Gift voucher, 1 page | Helvetica | DB Vertrieb GmbH, 26.12.2018 |

To build your own copy: the BahnCard invoice arrives as `BahnCard_Rechnung.pdf` in the email "Rechnung zu Ihrer BahnCard", and tickets arrive with the email "Buchungsbestätigung Deutsche Bahn". Black out the personal details before you use them.

### Public documents

| File name in `documents/` | Kind of document | Main typeface | Where |
|---|---|---|---|
| `db-fahrgastrechte-formular-2025-02-de.pdf` | Form (passenger rights claim) | DB Neo | https://cms.static-bahn.de/wmedia/redaktion/aushaenge/fahrgastrechte/Fahrgastrechte-Formular_deutsch-feb25-2.pdf |
| `db-passenger-rights-form-en.pdf` | The same form in English, 2019 version, 2 pages | DB Sans | https://www.bahn.de/wmedia/view/mdb/media/intern/fahrgastrechteformular-englisch.pdf |
| `db-fahrgastrechte-one-pager-de.pdf` | One-page information sheet | DB Sans, DB Head | https://cms.static-bahn.de/wmedia/redaktion/aushaenge/fahrgastrechte/FGR-im-Eisenbahnverkehr-One-Pager.pdf |
| `db-cargo-preisliste-2026-de.pdf` | Price list, 12 pages | DB Neo | https://www.dbcargo.com/resource/blob/13639406/081d226435f3defe50c0ef45913883b0/DB_Cargo_Preisliste_SuwB_2026-data.pdf |
| `db-cargo-leistungskatalog-2026-de.pdf` | Service catalogue with prices, 14 pages | DB Neo | https://www.dbcargo.com/resource/blob/13639398/c05a7982ddc5742c02d001c51aa506b5/DB_Cargo_Leistungskatalog_2026-data.pdf |
| `db-cargo-agb-2026-en.pdf` | General terms and conditions, 13 pages | DB Neo | https://www.dbcargo.com/resource/blob/13640144/616683a6fad30eff8c2421e138a7faf6/General-Terms-and-Conditions-of-DB-Cargo-AG-GTC-2026-data.pdf |
| `db-cargo-unternehmenspraesentation-2026-05-de.pdf` | Company presentation, 33 slides | DB Neo Office | https://www.dbcargo.com/resource/blob/13883634/409c37363669423dd2c25b3a5e3dd0ea/260513_DBCargo_Unternehmenspraesentation-data.pdf |
| `db-investor-update-2026-09-deck.pdf` | Investor deck | DB Neo Office | https://ir.deutschebahn.com/fileadmin/Deutsch/2026/Investor_Update_IIBF/II_InvestorUpdate_Sep_2026__IIBF.pdf |
| `db-daten-und-fakten-2023-de.pdf` | Facts and figures booklet | DB Sans, DB Head | https://ir.deutschebahn.com/fileadmin/Bildmaterial/2024/Daten_und_Fakten_2023_Deutsche_Bahn.pdf |

## To compare the result with

Onboarding does not read these.

- A DESIGN.md for Deutsche Bahn already exists: `design-md/deutschebahn/DESIGN.md` in the GitHub repository kwakseongjae/oh-my-design, also in our DesignSpecs dataset. A third party measured it from bahn.de on 26.09.2026. It covers the website only: red `#ec0016`, ink `#282d37`, and the website typefaces DB Screen Sans and DB Screen Head.
- DB UX Design System, DB's public design system for digital products: https://design-system.deutschebahn.com/ and https://github.com/db-ux-design-system/core-web. The tokens package `@db-ux/core-foundations` is Apache-2.0. The theme package `@db-ux/db-theme` has its own licence, which we have not read.

## Output

`output/` holds the result of the third run: `master_brand.json`, `brand-file.json` and one design system per planned document. Answers given: B for the primary colour (`#ED1C24`), B for the body typeface (DB Neo Sans), A for the text colour (`#231F20`). With the default answer A everywhere, the primary colour comes out as the pale pink.
