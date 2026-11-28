# Example set: Deutsche Bahn (the documents-only run)

A company with no brand guide to hand over. Onboarding gets 11 real Deutsche Bahn (DB) documents and no web page: invoices, a ticket, a voucher, forms, price lists and a facts booklet from 2015 to 2026.

Three more documents are on disk but not in the run: the 2026 ticket and two decks. They already contain the portal red `#EC0016`, so with them the documents alone show what the reveal is meant to show.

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

The last run: 11 files, 45 seconds, through a separate server instance with `READ_COMPANY_WEB=0`.

- **Five questions:** four were asked and one was parked.
  - heading typeface: DB Sans or DB Neo Sans;
  - body typeface: DB Sans or DB Neo Sans;
  - primary colour: `#FBD9C9` (a pale pink on two pages of one file) or `#ED1C24` (a red in five files). The pink has more weight, so the default answer picks it;
  - text colour: `#231F20` or `#000000`;
  - parked: an extra colour, `#0069B4` or `#2222FF`.
- **The portal red is not in these 11 files.** Five reds were measured: `#ED1C24`, `#E3000F`, `#E30613`, `#F2542E` and `#C90C0F`. None is `#EC0016`. That is what the reveal shows.
- **Typefaces:** 14 names were measured across the files. Only DB Sans against DB Neo Sans became a question.
- **Labels:** invoice, tariff sheet and company brochure were recognised. The ticket, the forms, the voucher and the terms were labelled "something else": the company was filed under rail freight service, and its plan has no ticket or form.
- **Web research** found one Marketingportal page as a brand page. It was not read, because `READ_COMPANY_WEB=0`. A server without that setting reads it, and the run is then no longer documents-only.

**Earlier runs that day, with all 14 files:**

- `#EC0016` was measured in three of them: the 2026 ticket and both decks. Those three are now extras.
- The 2023 BahnCard invoice was first taken for a second copy of the 2015 invoice and dropped: two different invoices on a similar, mostly white letter page. The check now compares the text when both files have a text layer, and both invoices are kept.

## The PDFs are not in the repo

`documents/` is gitignored. This repo is public, so it holds links, not copies. DB's investor-relations imprint also forbids copying and publishing its files. A missing file is reported and skipped.

### Redacted customer documents

These five are one customer's own documents, taken from the emails DB sent. Name, address, invoice, card, order and reservation numbers, the barcodes and the personalised watermarks are removed from the files, not just covered. Layout, fonts, colours, prices and VAT lines are unchanged. The tickets still show route and travel date.

| File name in `documents/` | Kind of document | Main typeface | In the run? | Sender, date |
|---|---|---|---|---|
| `db-bahncard-rechnung-2023-04-redacted.pdf` | Invoice, 2 pages | Droid Sans | yes | DB Fernverkehr AG, BahnCard-Service, 22.04.2023 |
| `db-bahncard-rechnung-2015-10-redacted.pdf` | Invoice, 2 pages, older letterhead with the "DB BAHN" logo | DB Office | yes | DB Fernverkehr AG, BahnCard-Service, 16.10.2015 |
| `db-online-ticket-2026-09-redacted.pdf` | Online ticket, 2 pages | Helvetica | extra | DB Fernverkehr AG, 16.09.2026 |
| `db-online-ticket-2015-11-redacted.pdf` | Online ticket with price and VAT table, older layout, 2 pages | Helvetica | yes | DB Vertrieb GmbH, 01.11.2015 |
| `db-geschenkgutschein-2018-12-redacted.pdf` | Gift voucher, 1 page | Helvetica | yes | DB Vertrieb GmbH, 26.12.2018 |

To build your own copy: the BahnCard invoice arrives as `BahnCard_Rechnung.pdf` in the email "Rechnung zu Ihrer BahnCard", and tickets arrive with the email "Buchungsbestätigung Deutsche Bahn". Black out the personal details before you use them.

### Public documents

| File name in `documents/` | Kind of document | Main typeface | In the run? | Where |
|---|---|---|---|---|
| `db-fahrgastrechte-formular-2025-02-de.pdf` | Form (passenger rights claim) | DB Neo | yes | https://cms.static-bahn.de/wmedia/redaktion/aushaenge/fahrgastrechte/Fahrgastrechte-Formular_deutsch-feb25-2.pdf |
| `db-passenger-rights-form-en.pdf` | The same form in English, 2019 version, 2 pages | DB Sans | yes | https://www.bahn.de/wmedia/view/mdb/media/intern/fahrgastrechteformular-englisch.pdf |
| `db-fahrgastrechte-one-pager-de.pdf` | One-page information sheet | DB Sans, DB Head | yes | https://cms.static-bahn.de/wmedia/redaktion/aushaenge/fahrgastrechte/FGR-im-Eisenbahnverkehr-One-Pager.pdf |
| `db-cargo-preisliste-2026-de.pdf` | Price list, 12 pages | DB Neo | yes | https://www.dbcargo.com/resource/blob/13639406/081d226435f3defe50c0ef45913883b0/DB_Cargo_Preisliste_SuwB_2026-data.pdf |
| `db-cargo-leistungskatalog-2026-de.pdf` | Service catalogue with prices, 14 pages | DB Neo | yes | https://www.dbcargo.com/resource/blob/13639398/c05a7982ddc5742c02d001c51aa506b5/DB_Cargo_Leistungskatalog_2026-data.pdf |
| `db-cargo-agb-2026-en.pdf` | General terms and conditions, 13 pages | DB Neo | yes | https://www.dbcargo.com/resource/blob/13640144/616683a6fad30eff8c2421e138a7faf6/General-Terms-and-Conditions-of-DB-Cargo-AG-GTC-2026-data.pdf |
| `db-cargo-unternehmenspraesentation-2026-05-de.pdf` | Company presentation, 33 slides | DB Neo Office | extra | https://www.dbcargo.com/resource/blob/13883634/409c37363669423dd2c25b3a5e3dd0ea/260513_DBCargo_Unternehmenspraesentation-data.pdf |
| `db-investor-update-2026-09-deck.pdf` | Investor deck | DB Neo Office | extra | https://ir.deutschebahn.com/fileadmin/Deutsch/2026/Investor_Update_IIBF/II_InvestorUpdate_Sep_2026__IIBF.pdf |
| `db-daten-und-fakten-2023-de.pdf` | Facts and figures booklet | DB Sans, DB Head | yes | https://ir.deutschebahn.com/fileadmin/Bildmaterial/2024/Daten_und_Fakten_2023_Deutsche_Bahn.pdf |

An extra is on disk but not read. To include one, move its entry from `extras` to `sources` in `example.json`.

## To compare the result with

Onboarding does not read these.

- A DESIGN.md for Deutsche Bahn already exists: `design-md/deutschebahn/DESIGN.md` in the GitHub repository kwakseongjae/oh-my-design, also in our DesignSpecs dataset. A third party measured it from bahn.de on 26.09.2026. It covers the website only: red `#ec0016`, ink `#282d37`, and the website typefaces DB Screen Sans and DB Screen Head.
- DB UX Design System, DB's public design system for digital products: https://design-system.deutschebahn.com/ and https://github.com/db-ux-design-system/core-web. The tokens package `@db-ux/core-foundations` is Apache-2.0. The theme package `@db-ux/db-theme` has its own licence, which we have not read.

## Output

`output/` holds the result of the run with 11 files: `master_brand.json`, `brand-file.json` and one design system per planned document. Answers given: DB Neo Sans for headings and for body text, `#ED1C24` for the primary colour, `#231F20` for the text colour. With the default answer A everywhere, the primary colour comes out as the pale pink and both typefaces as DB Sans.
