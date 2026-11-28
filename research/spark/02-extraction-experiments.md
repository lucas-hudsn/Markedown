# 02 · Extraction experiments: how much more can code measure?

*Sat 28 Nov 2026 · branch `spark-research` · hands-on prototypes on the DGX Spark (Linux aarch64, Node 22.23, MuPDF JS 1.28.6, PyMuPDF 2.2). Nothing in `onboarding/src` was changed.*

Question: beyond fonts, sizes, fill colours and hex codes, which design signals can be **measured deterministically** from a company's documents, how accurate is that on real files, and what does it cost to add to `measure.ts`?

## How to read the markers

| Marker | Meaning |
|---|---|
| **[run]** | I ran the prototype in `experiments/extract/` and the number is from its output |
| **[truth]** | Checked against a known answer: the app's example HTML, or the synthetic PDF built by `make_synthetic.py` |
| **[seen]** | I rendered the result and looked at it |
| **[infer]** | My reasoning; not run |

Effort figures are my estimates for productising in TypeScript inside `measure.ts`, including wiring into the evidence rows, not including UI.

---

## 1. Answer first

1. **The current pipeline reports wrong fill colours for print PDFs, and the fix is 25 lines.** `componentsToRgb` treats a 1-component colour as grey and converts CMYK naively. A spot colour at 100 % tint (`[1]`) therefore becomes **white**. In the Zalando 2014 annual report all 297 fills in "PANTONE 1505 C" (the orange) are reported as `#FFFFFF`; in DB "Daten & Fakten 2011" **99.3 % of the fill area** is wrong by more than ΔE00 2. Painting one pixel through MuPDF's own draw device gives the right value (`#FF6A00`) and works in the JS build. **[run]**
2. **Spot colour names are in the file and MuPDF JS hands them over.** `colorspace.getName()` returns `Separation(DeviceCMYK,PANTONE 7544 C)`. 7 of 17 real reports carry named inks, and in 4 of them the ink is the brand colour ("PANTONE 1505 C" in two Zalando reports, "DB Rot" in two DB reports). That is a *declared* value with no regex and no OCR. **[run]**
3. **Strokes are invisible today, and on some documents they are the only place the accent colour appears.** All three Zalando fact sheets report **zero** fills: their orange rules (`#FC6921`, 22 per page) are strokes. **[run]**
4. **Declared colours beyond hex: on the 4 real guides 42 of the 44 written values were found, plus 1 flagged as a typo, against 11 today** (with the synthetic guide: 54 + 1 of 56, against 15). CMYK, RGB, Pantone, RAL in the spellings real guides use. Joining each block of values to the swatch drawn next to it worked for 14 of 15 blocks (10 of 11 on the real guides) and found real contradictions inside published guides (a swatch that is ΔE00 5.8 away from its own hex code; a CMYK value of "Y193"). **[run]**
5. **Line height, letter-spacing, uppercase, margins and columns are exact on the files with a known answer** and stable on real reports: leading agrees on 72–95 % of line steps in running-text documents. **[truth]** **[run]**
6. **Logos: the right mark was the first or second candidate on 10 of 13 files**, exported as a true vector SVG and a PNG crop. **[seen]**
7. **PPTX and DOCX give the most per line of code**: theme colours, fonts, placeholder boxes and style sheets, read with the standard library. The real template's brand fonts sit in the *layouts*, not in the theme, so the theme alone is not enough. **[run]**
8. **A modular type scale is noise on real documents.** It was detected on the synthetic file (planted ratio 1.25, p < 0.001) and on **none of the 19 real documents** that use enough sizes to fit (21 tested). An 8 pt spacing grid showed up in 3 Zalando files. Do not ship a "type scale ratio" token from PDFs. **[run]**
9. **The `name` table is a dead end.** Only 15 of 218 embedded fonts still carry a real family name; subsetting strips it or replaces it with the subset tag. The font descriptor's `/FontFamily` key (135 of 236 fonts) and the full `BaseFont` name are the usable sources. **[run]**
10. **Web measuring does run on this machine**: a Playwright Chromium is in `~/.cache/ms-playwright/chromium-1243/chrome-linux-arm64/chrome`; with `CHROME_PATH` set to it `measureUrl("https://example.com")` returned in 3.2 s. **[run]**

Everything except the fontTools cross-check and the office files runs under the `mupdf` npm package already in the app.

---

## 2. What was run, on what

**Setup.** `npm install` in `onboarding/` (32 packages; it rewrote `package-lock.json`, which I restored with `git checkout`, so use `npm ci` next time). A Python venv with pymupdf, fonttools, pillow, numpy, python-pptx and python-docx in the session scratch directory. No browser, no system package was installed. No call to the Ollama server.

**Test files (23 PDFs, 3 office files).**

| Set | Files | Answer key |
|---|---|---|
| App example | `onboarding/data/examples/example-document.pdf` | its `.html` source |
| Synthetic | `synthetic-brand-guide.pdf`, 4 pages, built by `experiments/extract/make_synthetic.py` (fictitious company): CMYK and spot swatches, a planted declared ≠ drawn colour, rounded cards 4/8/12 pt, 0.5 and 1.5 pt rules, a gradient, a 3-colour raster, a two-column page, 0.12 em tracked label, a repeating vector logo, a scanned page | `synthetic-truth.json`, written by the same script |
| Deutsche Bahn | 7 PDFs in `research/demo-candidates/deutsche-bahn/sources` (2011–2026: brochures, reports, one deck) | brand portal pages in `ground-truth/` (colours only used here) |
| Zalando | 10 PDFs in `research/demo-candidates/zalando/sources` (2014–2026) | same |
| Downloaded guides | 4 public brand-guideline PDFs and 1 PowerPoint template, see §9 | none; inspected by eye |
| Office | the downloaded `.pptx`, plus a `.docx` and `.pptx` made with python-docx / python-pptx with known values | the values I set |

Only the first 12 pages of each PDF are read, as in the app.

**Not available.** Firecrawl had no credits left, so the downloads were found with web search and fetched with `curl`. `tesseract` is not installed, so OCR was not tested.

---

## 3. Baseline: what `measurePdf` returns today

Ran `baseline.mts`, which imports the app's own `measure.ts`, on all 23 PDFs (under 0.35 s each). **[run]**

**On the example PDF** it is complete for what it claims: 3 families, 14 sizes, all 7 text colours, all fill colours, 4 of 4 declared hex codes with role, 2 of 2 declared typefaces with role. **[truth]** Missing against the HTML source: line height 1.5, the three letter-spacing values, uppercase, 22 mm margins, numeric weights, the 5 mm list indent, rule widths.

**On real files** four defects show:

| Defect | Evidence |
|---|---|
| Spot and CMYK fills get the wrong colour | Share of fill area off by ΔE00 > 2: DB 2011 **99.3 %**, Zalando 2014 **14.0 %**, DB 2021 11.3 %, Zalando 2016 magazine 8.7 %, DB 2016 3.0 %, 12 RGB-only files 0 %. Typical errors: PANTONE 7544 C at 100 % → `#FFFFFF` (is `#94A1A9`); CMYK 80/0/80/0 → `#33FF33` (is `#09B26A`). Text colours are right, because structured text is converted by MuPDF itself. |
| Strokes are ignored | 3 Zalando fact sheets: 88 strokes each, 0 usable fills, so `fills` is empty. |
| Font names are cut off | MuPDF keeps 31 characters *including* the 7-character subset tag: `DBSans Cond Altern 5.22 Re`, `Zalando Sans Regular Itali`. 49 of 236 fonts (21 %) are affected. |
| Declared values: hex only | 15 of the 56 colour values written in the 5 guides; on the real guides the label next to it is "HEX", "Teal" or empty, so 0 of 11 got a role hint. No declared values at all in the 17 reports (they contain none in writing; they do contain spot names, §4a). |

---

## 4. Signal by signal

| # | Signal | Works? | Accuracy, and on which files | Library | Effort | Gotchas |
|---|---|---|---|---|---|---|
| a1 | True fill colour for CMYK / spot / ICC | **Yes** | Synthetic: spot `[1]` → `#F9A419`, was `#FFFFFF`. Zalando 2014: PANTONE 1505 C → `#FF6A00`; text in the same ink is `#FF6B00` via the text path. | MuPDF JS | 25 lines, 1 h | `DrawDevice.fillPath` in mupdf.js takes 1, 3 or 4 components only: DeviceN with 2 or 5+ inks cannot be converted (1 object in ~6,000 in DB 2011). Use sRGB values directly for DeviceRGB / sRGB ICC: the draw path rounds by ±1. |
| a2 | Spot colour names | **Yes** | Named inks in 7 of 17 reports, 0 of 4 guides: PANTONE 7544 C, 540 C, 1505 C, 300, 376, 130, "DB Rot", "Silber", "Yellow 500_M1". | MuPDF JS | 15 lines, 0.5 h | Names are free text: "PANTONE 300 � IB15" (broken encoding), "SD intern 21". The sRGB of a name is file-specific: PANTONE 1505 C is `#FF6A00` in one Zalando file and `#EF7D24` in another. The name is the token; the hex is evidence. |
| a3 | Declared CMYK / RGB / Pantone / RAL / HKS / NCS in writing | **Yes** | Real guides: **42 valid + 1 flagged of 44** (today: 11); CEPOL 8 / 8, PCI 4 / 4, Planar 12 / 12, SEFARI 18 + 1 / 20. With the synthetic guide 54 + 1 of 56 (today: 15). The flagged one is a typo in the guide ("Y193"). The miss is "PANTONE C001", not a Pantone number. | regex on MuPDF lines | 60 lines, 1.5 h | Real spellings: `CMYK: 0.18.100.0`, `RGB: 252.205.4`, `76 \| 49 \| 0 \| 0`, `PMS: 2727C`, `R233 G80 B14`. A loose Pantone pattern matched "Pantone reference based" until it required a number or a known ink name. RAL matched only on the synthetic file; the HKS and NCS patterns never met an example and are untested. |
| a4 | Join declared value ↔ drawn swatch | **Yes, with a known miss** | 14 of 15 blocks joined. Synthetic: planted green mismatch found (ΔE00 3.2). Real: SEFARI 3 of 5 swatches differ from their own hex (ΔE00 4.0, 4.6, 5.8); CEPOL navy states RGB 1/35/87 and HEX #011042, which are ΔE00 6.5 apart, and the swatch matches the RGB. | MuPDF JS | 80 lines, 2 h | The miss: a swatch that is a page-sized panel (Planar blue). Values belong together as a *block* (stacked lines, up to 100 pt apart). Among the nearest shapes the one closest in colour is taken, so "differs" means no adjacent shape shows the stated colour. CMYK-declared vs sRGB-drawn is not comparable without a profile: the synthetic 100/70/0/0 swatch renders `#005AAA`, its stated hex is `#0050D8` (ΔE00 8). |
| b | Logo candidates, SVG + PNG, clear space | **Mostly** | Logo is candidate 1 or 2 on **10 of 13** files (CEPOL, PCI, SEFARI, DB ×3, Zalando ×3, synthetic). No candidate on 3: Planar (logo shown as page-sized art), Zalando Q3 2024 statement, and the app example (its "logo" is one plain square). | MuPDF JS | 150 lines, 4 h | Proximity clustering splits a mark from its word mark when the gap exceeds 4 pt (synthetic, PCI, Zalando 2014: two candidates each). A master-slide logo can be hidden under the cover picture: crop from the second page it appears on. A repeated section tab outranked the SEFARI logo. Image logos have no SVG. The model still has to say "this is the logo"; code supplies the regions. Clear space is the *observed* minimum (e.g. CEPOL 7 pt = 0.31 × logo height), not the rule. |
| c1 | Page size and format | **Yes** | A4, Letter and 16:9 named where they apply on all 23, other formats "custom" (DB brochures 105 × 210 mm); "sizes differ between pages" flagged on 5 reports (cover spreads). | MuPDF JS | 15 lines | — |
| c2 | Margins | **Yes on uniform documents** | Example: 62 pt left and right = 22 mm. **[truth]** Synthetic: 57 / 57 pt = 20 mm. **[truth]** Real: the two Zalando statements agree on one content margin on 91–100 % of pages; brochures and decks scatter (17–73 %). | MuPDF JS | 40 lines, 1 h | Text alone understates the right margin with ragged-right text (86 instead of 57 pt on the synthetic file); rules, shapes and pictures must count. Full-bleed pictures give 0. Report the share of pages that agree and drop it below ~60 %. |
| c3 | Columns and gutter | **Yes on text pages** | Synthetic: 2 columns of 233 pt, gutter 16.2 (truth 232.9 / 16). **[truth]** DB 2022 interim report: 2 × 247 pt, gutter 12.8, on 3 pages. Decks: nothing useful. | MuPDF JS | 40 lines, 1 h | List and quotation indents look like columns; a start inside the previous column is an indent (the example's 14 pt list indent = 5 mm was caught this way). Take the start from the measured x, not from the histogram bin (bin error was 1.3 pt). |
| c4 | Leading and paragraph spacing | **Yes** | Example 15.75 pt = 1.5 ×; synthetic 15 pt = 1.5 ×. **[truth]** Real running text: 1.5 × (DB 2022, 92 % of 398 steps; Zalando 2014, 72 %), 1.75 × (Zalando statements, 75–80 %). Paragraph gap = one empty line in 8 of the 17 reports. | MuPDF JS | 40 lines, 1 h | Baseline-to-baseline, same column, same size. Bounding-box gaps are font-dependent and useless. Decks give 1.2 × with weak support (41–69 % of steps, or under 10 samples). Table rows mix into "paragraph gaps". |
| d1 | Corner radius | **Yes** | Synthetic 4 / 8 / 12 pt exact. **[truth]** SEFARI: 12 pt on all 21 rounded shapes. Planar: 12 pt. DB deck: 8–9 pt. Zalando 2026 deck: 0 rounded, 302 square. | MuPDF JS | 40 lines, 1 h | PowerPoint corners come out as 7.9–9.1 pt for one intended radius: round to 0.5 pt and report the mode. Circles and pills must be separated (CEPOL: 2,212 speckle dots). |
| d2 | Stroke widths and colours | **Yes** | Synthetic 0.5 and 1.5 pt, `#D5DAE0` and `#1F2933`. **[truth]** Real: hairlines 0.25–0.3 pt and 1 pt dominate. | MuPDF JS | 25 lines, 0.5 h | Width is in user space: multiply by the CTM scale. Chrome and Word draw rules as thin *filled* rectangles, and Chrome snaps `.2mm` to 0.75 pt (the example). White strokes (table cell gaps) dominate counts: weight by length, not by count. |
| d3 | Gradients | **Presence only** | Synthetic 1, PCI 2, DB 2016 15, all others 0. | MuPDF JS | 5 lines | `Shade` exposes only its bounds in mupdf.js. Colour stops need the PDF object or a render sample. Shadows: none found in any file as a vector construct. |
| e1 | Letter-spacing | **Yes** | Example: −0.01, +0.02, +0.12 em, all three exact. **[truth]** Zalando 2014 headline +0.143 em, confirmed with the font program's own advance widths via PyMuPDF (0.143) and by eye. **[seen]** | MuPDF JS | 20 lines, 0.5 h | Glyph origin distance minus the glyph's quad width, median per line. Kerning adds ±0.01 em noise: report only \|value\| ≥ 0.015. DB body text shows a constant +0.02 em, which is InDesign tracking, not an error. |
| e2 | Uppercase headings | **Yes** | Example specimen label, synthetic label. **[truth]** DB: uppercase + 0.05 em on headlines in 4 reports. | MuPDF JS | 5 lines | Group by font *and* size; grouped by size alone the one uppercase label is outvoted. |
| e3 | Numeric weight | **Partly** | A numeric weight in the file for 174 of 236 fonts (descriptor `/FontWeight` 163, OS/2 `usWeightClass` 31, overlapping); with the style word as fallback, 210 of 236. Where file and style word both speak they agree for 131 of 150. | MuPDF JS (PDF objects) | 50 lines, 1.5 h | The file says 700 for every "Black" (4 fonts). The file is better for real intermediate weights (250, 325) and for names like `PlanarSansSemiBold-Regular` (600). Rule: take the file's number, except take 900 when the name says Black / Heavy. |
| e4 | Real family name | **Mostly no** | Font program `name` table: 15 of 218. Descriptor `/FontFamily`: 135 of 236, properly spaced ("DB Sans Cond Altern", "Avenir Next"). | MuPDF JS | included in e3 | Office exports write the subset tag into the name table ("NOQWHC+AvenirNext-Bold"). `/FontFamily` sometimes carries the weight ("DB Head Light") or is plainly wrong (one "AvenirNext-Bold" says "Myriad Pro"). Use it as a better label, keep the regex as fallback, read `BaseFont` to avoid the 31-character cut. |
| e5 | Embedded / subset | **Yes** | 218 of 236 embedded, 217 subset; fontTools agrees on 218. | MuPDF JS | included | — |
| f1 | Dominant colours of pictures | **Yes, modest value** | Synthetic: `#0B3D5C` 50 %, `#E8A33D` 30 %, `#F2EFE8` 20 %, exact. **[truth]** Real photos give plausible palettes (DB: blue-grey; Zalando 2026: terracotta `#C96C48`). | MuPDF JS | 90 lines, 2 h | Pictures with a soft mask come back as `#000000 100 %` (DB deck icons): compose with `getMask()` or skip. Pooled over a document the result is mostly grey: useful as "imagery is cool and desaturated", not as a colour token. |
| f2 | Scanned page (no text layer) | **Colours yes, text no** | Detection (no characters, one image over > 85 % of the page) correct on the synthetic scan. Chromatic colours from the 100 dpi rendering: all 3 chromatic swatches (blue, amber, green: `#00AF50` for `#00B050`) plus the picture's colours; the graphite swatch is neutral and is filtered out with the paper. | MuPDF JS | 30 lines, 1 h | No OCR on this machine. Without text there are no sizes, fonts or declared values: route the page picture to the vision model and mark every value as "from pixels". |
| g1 | PPTX theme, masters, layouts | **Yes** | Real template: 12 theme colours (`#4B2E83`, `#E8D3A2` …), 3 masters, 15 layouts, 27 of 27 placeholders with box and size. | Python stdlib (zip + XML) | 190 lines done; TS port 4–6 h | Theme fonts say Calibri; the brand fonts ("Encode Sans", "Open Sans") are overrides in the layouts. Colours are references (`tx2`) that resolve through the master's colour map. |
| g2 | DOCX styles, page, margins | **Yes** | Synthetic: 13 of 13 planted values (page, 4 margins, Heading 1 font / size / bold / colour / spacing, Normal font / size / line / spacing). **[truth]** | Python stdlib | same file | No real corporate DOCX was tested. Styles inherit (`basedOn`): resolve the chain before reporting. |
| g3 | Office → PDF → existing pipeline | **Sizes and colours yes, fonts no** | LibreOffice headless converted the PPTX and DOCX in 3.1 s; `measurePdf` then gave the right sizes (20 / 24 / 30 / 50) and colours. | LibreOffice | 1 h if `soffice` exists | Fonts that are not installed are substituted (everything became DejaVu Sans). MuPDF JS opens PPTX / DOCX itself but reflows them as 11 pt Nimbus Roman on a 420 × 595 page: text only. |
| 3a | Modular type scale | **No** | Synthetic p < 0.001. Real: 21 tested, 2 have too few sizes, 0 of 19 with p < 0.05, 2 "weak" (p 0.11 and 0.13). | — | 80 lines done | Real documents use 10–25 sizes. Any set of sizes fits ratio 1.067. Without the random baseline this would have looked like a result. |
| 3b | Spacing base unit | **Rarely** | 8 pt grid: Zalando Q3 2024 statement 65 %, Q3 2026 statement 70 %, Q3 2026 fact sheet 66 % of baseline steps (7.5–8 × chance). Elsewhere only the leading itself. | — | same file | Print documents are built on a baseline grid (the leading), not on 4 / 8 pt. |

### Notes that do not fit in a cell

**a1, why one pixel.** MuPDF JS has no "convert this colour" call. `new DrawDevice(identity, 1×1 pixmap).fillPath(unitSquare, …, colorspace, color, 1)` runs the file's own tint transform and MuPDF's CMYK conversion, and `getPixels()` returns sRGB. Cached per colour space and components, it added nothing measurable to the run time (0.1–0.4 s per document for the whole colour pass).

**a4, what the join is for.** It is the first fully automatic *declared vs. drawn* check: no model, no human. It turns "the guide says #E51F1E" into "the guide says #E51F1E and paints #D22630 next to it", which is exactly the kind of disagreement the A/B step asks about.

**b, how candidates are found.** (1) Hash every path and image by position, size, colour and complexity; anything at the same place on ≥ 30 % of pages is page furniture. (2) Cluster furniture by proximity (4 pt). (3) Keep compact groups with at least 12 path segments or an image; score repetition, corner position and curve count. (4) Page 1 is also clustered on its own, for covers and one-pagers. This also answers the gap named in `research/onboarding-test/RESULTS.md` (vector logos never became regions).

**c, margins need two numbers.** "Text margin" and "content margin" differ and both are honest. The token wants the content margin; the text margin is what a generated text block should respect.

---

## 5. Experiment 3 in one paragraph

`scales.mjs` fits eight ratios (1.067 … 1.618) to the sizes in use and reports p: the share of 2,000 random size sets (same count and range, rounded to 0.25 pt like the real ones) that fit their best ratio at least as well. It finds the planted 1.25 on the synthetic file (mean error 0.26 %, p = 0.000) and nothing on the 19 real documents with at least three sizes besides body (p between 0.11 and 0.92; the app's example, whose sizes were picked by hand, scores 0.93). For distances it reports how many times more often than chance the baseline steps land on a unit. **Recommendation:** export the measured sizes with their roles and the measured leading; do not derive a ratio. Offer "8 pt grid" only when the lift is above ~5 × and the unit is not the leading.

---

## 6. Recommended additions to `measure.ts`

In order of value per hour. The sketches are condensed from prototypes that ran under `mupdf` 1.28.6. `toSrgb`, the Pantone pattern, `roundedRect` and the font loop were run as printed (without the type annotations); `bboxOf` and `addStroke` stand for code `measure.ts` already has.

### 6.1 Convert every colour the way MuPDF does, and keep where it came from (1.5 h)

Fixes the white-spot-colour defect and yields spot names.

```ts
const srgbCache = new Map<string, RGB | null>();
let px: mupdf.Pixmap, unit: mupdf.Path;

/** Any PDF colour to sRGB: paint one pixel through MuPDF's draw device and read it back. */
function toSrgb(cs: mupdf.ColorSpace, color: number[]): RGB | null {
  const type = cs.getType();
  if (type === "Gray" && cs.getName() === "DeviceGray") return [color[0], color[0], color[0]];
  if (type === "RGB" && /DeviceRGB|sRGB/.test(cs.getName())) return [color[0], color[1], color[2]];  // already sRGB
  if (![1, 3, 4].includes(color.length)) return null;                   // mupdf.js limit: DeviceN with 2 or 5+ inks
  const key = cs.getName() + "|" + color.map((v) => v.toFixed(4)).join(",");
  if (srgbCache.has(key)) return srgbCache.get(key)!;
  px ??= new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 1, 1], false);
  if (!unit) { unit = new mupdf.Path(); unit.rect(0, 0, 1, 1); }
  px.clear(255);
  const dev = new mupdf.DrawDevice(mupdf.Matrix.identity, px);
  dev.fillPath(unit, false, mupdf.Matrix.identity, cs, color, 1);
  dev.close();
  const p = px.getPixels();
  const out: RGB = [p[0] / 255, p[1] / 255, p[2] / 255];
  srgbCache.set(key, out);
  return out;
}

/** "Separation(DeviceCMYK,PANTONE 137 C)" -> "PANTONE 137 C" */
const spotName = (cs: mupdf.ColorSpace) => /^Separation\(.*,([^,]*)\)$/.exec(cs.getName())?.[1].trim() ?? null;
```

In `fillPath`, replace `rgbToHex(componentsToRgb(color))` with `toSrgb(colorspace, color)` (skip the shape when it returns null), and add to `Fill`: `space: "rgb" | "gray" | "cmyk" | "spot" | "icc"`, `spot?: string`, `raw: number[]`. Emit one `Declared` row per spot name (`kind: "color"`, `value` = the 100 % tint as hex, `label` = the ink name, a new field `system: "pantone" | "spot"`), because a named ink is the document stating its colour.

### 6.2 Strokes (0.5 h)

```ts
strokePath(path, stroke, ctm, colorspace, color, alpha) {
  if (alpha < 0.1) return;
  const rgb = toSrgb(colorspace, color);
  if (!rgb) return;
  const width = stroke.getLineWidth() * Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2]));
  const [x0, y0, x1, y1] = bboxOf(path, ctm);                 // the walker that fillPath already has
  const length = Math.max(x1 - x0, y1 - y0);
  addStroke(p + 1, rgbToHex(rgb), Math.round(width * 20) / 20, length, !!stroke.getDashes()?.length);
}
```

New `Measurement.strokes: { page, color, width, length, dashed }[]`. Feed stroke colours into the same colour evidence as thin fills (area = length × width), so a rule colour counts whether the producer stroked or filled it.

### 6.3 Declared colours in every notation, joined to their swatch (3.5 h)

```ts
const N = "(\\d{1,3})", S = "\\s*[/|,;·.\\s]\\s*";
const PATTERNS: [string, RegExp][] = [
  ["hex", /#([0-9A-Fa-f]{6})\b/g],
  ["cmyk", new RegExp(`\\bC\\s*:?\\s*${N}%?${S}M\\s*:?\\s*${N}%?${S}Y\\s*:?\\s*${N}%?${S}K\\s*:?\\s*${N}%?`, "g")],
  ["cmyk", new RegExp(`\\bCMYK\\s*:?\\s*${N}%?${S}${N}%?${S}${N}%?${S}${N}%?(?!\\d)`, "gi")],
  ["rgb", new RegExp(`\\bRGB\\s*:?\\s*${N}${S}${N}${S}${N}(?!\\d)`, "gi")],
  ["rgb", new RegExp(`\\bR\\s*:?\\s*${N}${S}G\\s*:?\\s*${N}${S}B\\s*:?\\s*${N}(?!\\d)`, "g")],
  // ink-name list shortened here; the full one is PANTONE_NAME in colours.mjs
  ["pantone", /\b(?:Pantone|PMS)\s*:?\s*((?:\d{3,4}|Black(?:\s[2-7])?|Cool\sGr[ae]y\s\d{1,2}|Warm\sGr[ae]y\s\d{1,2}|Reflex\sBlue|Process\s\w+)\s?(?:CP|UP|TCX|TPX|C|U|M)?)(?![A-Za-z0-9])/gi],
  ["ral", /\bRAL\s*:?\s*(\d{4})\b/g],
];
// CMYK components above 100 or RGB above 255 are kept with `invalid: true`: a typo in the source is a finding.
```

Then (a) group hits into blocks (same page, overlapping x, at most 100 pt apart vertically, no second value of the same kind), (b) for each block take the filled shapes of swatch size (≥ 12 × 12 pt, ≤ 20 % of the page) that it sits on or that lie above or left of it within 150 pt, nearest per distinct colour, at most 8, (c) attach the one closest to the block's hex / RGB with its ΔE00. Full code: `experiments/extract/colours.mjs`, functions `findDeclaredColours`, `groupBlocks`, `joinSwatch`.

Extend `Declared` with `system` (`hex | rgb | cmyk | pantone | ral | hks | ncs`), `components?: number[]`, `block: number` and `swatch?: { hex, space, spot?, delta_e }`. A block gives the role label once for all its values, which also repairs the "label is 'HEX'" problem: take the label from the first non-value line above the block.

### 6.4 Text geometry from the walker that is already there (3.5 h)

`onChar` already receives `origin` and `quad`; `beginLine` receives the bbox. Keep, per line: the median origin y (baseline), the first origin x, the dominant size, and

```ts
// letter-spacing in em: distance between neighbouring origins minus the glyph's own advance
if (prev && prev.font === name && prev.size === size && prev.c.trim() && c.trim())
  extra.push((origin[0] - prev.x - prev.w) / size);
prev = { c, x: origin[0], w: quad[2] - quad[0], font: name, size };
// endLine: tracking = extra.length >= 4 ? median(extra) : null;  upper = letters.length >= 4 && letters === letters.toUpperCase()
```

After the page loop:

- **leading** = mode (0.25 pt bins) of baseline differences between consecutive body-size lines whose start x agrees within 2 pt; keep the share of steps that agree;
- **paragraph gap** = mode of the differences that exceed 1.15 × leading, minus the leading;
- **margins** = per page, page edge to the bounding box of all text lines, and separately of text + shapes + pictures; then the mode across pages with the share of pages that agree;
- **columns** = per page, clusters of body-line start x (≥ 10 % of the lines), width = widest line in the cluster, a start inside the previous column is an indent.

New `Measurement.geometry`, shaped like the JSON that `JSON=1 node geometry.mjs file.pdf` prints. Add `tracking_em` and `uppercase` to `TextRun` (they belong to the run key only when non-zero, so the number of runs barely grows).

### 6.5 Corner radius (1 h)

```ts
/** Radius of an axis-aligned rounded rectangle, or null. `segs` are the path segments in page space. */
function roundedRect(segs: Seg[], bbox: number[]): { radius: number; pill: boolean } | null {
  const curves: { from: number[]; to: number[] }[] = [];
  let cur: number[] = [0, 0], lines = 0;
  for (const s of segs) {
    if (s[0] === "M") cur = [s[1], s[2]];
    else if (s[0] === "L") { if (Math.hypot(s[1] - cur[0], s[2] - cur[1]) > 0.01) lines++; cur = [s[1], s[2]]; }
    else if (s[0] === "C") { curves.push({ from: cur, to: [s[5], s[6]] }); cur = [s[5], s[6]]; }
  }
  if (curves.length !== 4 || lines > 5) return null;              // 4 corners, at most 4 edges and a closing line
  const onEdge = (p: number[]) => [p[0] - bbox[0], p[0] - bbox[2], p[1] - bbox[1], p[1] - bbox[3]].some((d) => Math.abs(d) < 0.05);
  const radii: number[] = [];
  for (const c of curves) {
    const dx = Math.abs(c.to[0] - c.from[0]), dy = Math.abs(c.to[1] - c.from[1]);
    if (Math.abs(dx - dy) > 0.05 * Math.max(dx, dy) + 0.05) return null;   // an elliptical corner, or not a corner
    if (!onEdge(c.from) || !onEdge(c.to)) return null;                      // a corner touches two sides of the box
    radii.push((dx + dy) / 2);
  }
  const r = radii.reduce((a, b) => a + b, 0) / 4;
  if (radii.some((x) => Math.abs(x - r) > 0.05 * r + 0.05)) return null;    // four different corners
  return { radius: r, pill: r >= Math.min(bbox[2] - bbox[0], bbox[3] - bbox[1]) / 2 - 0.1 };
}
```

New `Measurement.radii: { pt, count }[]`, rounded to 0.5 pt, pills and circles counted apart. Needs the segment list from the path walker (today it keeps only the bounding box), which 6.6 needs too.

### 6.6 Graphic regions and logo candidates (4 h)

Port `readObjects`, `logoCandidates`, `toSvg` and `toPng` from `experiments/extract/logo.mjs`. Return the top six candidates with bbox, pages, colours and observed clear space; store the SVG and a PNG crop next to the page pictures. Send the crops (not the page) to the labelling model with the question "logo / icon / chart / decoration". One trap to copy: the scale matrix goes into `page.run(device, matrix)`, and the `DrawDevice` gets the identity; doing both doubles the scale.

### 6.7 Fonts from the PDF objects (1.5 h)

```ts
const pdf = doc as mupdf.PDFDocument;
for (let i = 1; i < pdf.countObjects(); i++) {
  const o = pdf.newIndirect(i).resolve();
  if (!o.isDictionary() || !o.get("Type").isName() || o.get("Type").asName() !== "Font") continue;
  const sub = o.get("Subtype").asName();
  if (sub === "CIDFontType0" || sub === "CIDFontType2") continue;                 // reached through the Type0 parent
  const base = o.get("BaseFont").asName();                                        // full name, not cut at 31 characters
  const d = sub === "Type0" ? o.get("DescendantFonts").get(0).get("FontDescriptor") : o.get("FontDescriptor");
  const embedded = d.isDictionary() && ["FontFile", "FontFile2", "FontFile3"].some((k) => d.get(k).isStream());
  const weight = d.isDictionary() && d.get("FontWeight").isNumber() ? d.get("FontWeight").asNumber() : null;
  const family = d.isDictionary() && d.get("FontFamily").isString() ? d.get("FontFamily").asString() : null;
}
```

Match to `TextRun` by the untruncated prefix of `raw_font`. Add `weight` (file value; 900 when the style word is Black / Heavy and the file says 700; otherwise the style-word table in `fonts.mjs`), `embedded`, `subset`, and prefer `family` from `/FontFamily` when it does not end in a weight word. A font that is not embedded is worth a row in `gaps`: the measured widths are then those of a substitute.

### 6.8 Pictures and scans (3 h, lower priority)

`dominant()` in `images.mjs` (k-means in OKLab, farthest-point seeding, deterministic) on `image.toPixmap()` for pictures above icon size, skipping those with a mask. For a page with fewer than 20 characters and one image over 85 % of the page: set `source: "scan"`, run the same function on the 100 dpi page picture with near-neutral pixels removed, and mark every colour from it `extractor: "pixels"` so that scoring can trust it less than a vector fill.

### What I would not add

- A type-scale ratio (§5).
- Gradient stops and shadows from PDFs: the JS binding exposes only the shading's bounds, and they were rare in these files.
- The font program's `name` table (§4 e4).

---

## 7. What needs Python, or another tool

| Need | Why not in the Node app | Option |
|---|---|---|
| PPTX / DOCX declared values | Node has no unzip in the standard library; `mupdf` reflows office files | (a) port `office_theme.py` to TypeScript: a ZIP central-directory reader over `zlib.inflateRawSync` is ~40 lines, the XML reads are regex-level; 4–6 h **[infer]**. (b) call the 190-line Python script as a subprocess and read its `--json`; 1 h, adds a Python runtime. |
| Layout of office files as rendered | needs a renderer | `soffice --headless --convert-to pdf` (3 s here), then the existing pipeline. Fonts are substituted unless installed, so take fonts from (a), sizes and colours from this. |
| OCR for scans | no engine in MuPDF's WASM build | not installed here and not tested; the vision model on the Spark is the natural route (another agent benchmarks it). |
| Reading an embedded font program in depth (glyph coverage, variable-font axes) | possible in JS but long | fontTools, as in `fonts_fonttools.py`. Not needed for any token above. |
| ICC-accurate CMYK → sRGB with the document's output intent | MuPDF JS converts without it | PyMuPDF or LittleCMS. Not needed: comparing declared CMYK with drawn CMYK components avoids the conversion. |

Everything in §6 runs in the current stack with no new dependency.

---

## 8. Failures, limits, not checked

- **Not re-scored by hand at scale.** "54 of 56 declared values" and "14 of 15 swatch joins" are counted against my own reading of five documents. The logo result is from looking at the exported crops of 10 files, once.
- **Small sample of guides.** Four real brand guides, all in English, all with selectable text. No German guide, no guide with outlined text, no real corporate DOCX.
- **The swatch join picks the best-matching of the nearby shapes.** That makes it robust to layout, but a wrong value could "match" an unrelated shape of the right colour that happens to be near. Not observed, not ruled out.
- **Margins, columns and paragraph gaps are weak on decks and brochures**; the share-of-pages figure says so, and a threshold has to be chosen.
- **Clear space** is an observation in one layout, not the guide's rule. The rule is in the guide's text and drawing ("one x-height"), which code does not read.
- **DeviceN colours with 2 or 5+ inks** are skipped (mupdf.js argument check). One occurrence in the test set.
- **12-page cap.** Brand colours on page 40 of a report are not seen. Unchanged from the app.
- **MuPDF's CMYK conversion is not the designer's.** CMYK 0/100/100/0 renders `#ED1C24`; DB's portal gives `#EC0016` for the same ink. Fine for grouping, not for stating a hex.
- **OCR, hidden-text removal, tagged-PDF structure (headings from tags), optional-content layers**: not tested.
- **`npm install` changed `package-lock.json`** (npm 10.9.9 dropped `libc` fields). Restored; the working tree has only `research/` as untracked.

---

## 9. Downloaded test files (scratch only, not in the repo)

Fetched 28 Nov 2026 with `curl` from the publishers' own sites, kept in the session scratch directory, read with `python -I`. Their text was treated as data.

| File | Source | Bytes | sha256 (first 12) |
|---|---|---|---|
| CEPOL brand guidelines 2025, use of logo (6 p.) | `cepol.europa.eu/api/assets/media/downloads/2025/CEPOL-Brand-guidelines-2025_use-of-logo.pdf` | 377,985 | `8094464c944c` |
| PCI SSC public brand style guide (7 p.) | `pcisecuritystandards.org/wp-content/uploads/2024/06/PCI_SSC_Public_Brand_Style_Guide.pdf` | 1,786,738 | `35c85f44c95f` |
| SEFARI brand quick reference guide (6 p.) | `sefari.scot/sites/default/files/SEFARI-Brand-Quick-Reference-Guide.pdf` | 254,647 | `9be5b068a1d8` |
| Planar logo usage guidelines (9 p.) | `planar.com/media/01riwav0/planar-logo-usage-guidelines.pdf` | 460,891 | `40f70b778814` |
| University of Washington PowerPoint template, 16:9 "Solid" | `cdn.uw.edu/wp-content/uploads/sites/98/2024/11/22173152/PPT_Template_16x9-Solid_a11y.pptx` | 576,651 | `037e64fe2201` |

Five downloads of the six allowed.

---

## 10. Prototypes

In `research/spark/experiments/extract/`. They hold no third-party data and load `mupdf` from `onboarding/node_modules` (or `MUPDF_JS=/path/to/mupdf.js`).

| File | Experiment | Run |
|---|---|---|
| `baseline.mts`, `ts-resolve.mjs` | 1 | `node --import ./ts-resolve.mjs --no-warnings baseline.mts file.pdf` |
| `make_synthetic.py` | answer key | `python make_synthetic.py OUT_DIR` |
| `lib.mjs`, `deltae.mjs` | shared: `toSrgb`, `describeSpace`, `pathInfo`, CIEDE2000 | — |
| `colours.mjs` | 2a | `node colours.mjs file.pdf` (`VERBOSE=1` lists every block) |
| `logo.mjs` | 2b | `node logo.mjs file.pdf outDir` |
| `geometry.mjs` | 2c, 2e | `node geometry.mjs file.pdf` (`JSON=1` for the object) |
| `shapes.mjs` | 2d | `node shapes.mjs file.pdf` |
| `fonts.mjs`, `fonts_fonttools.py` | 2e | `node fonts.mjs file.pdf`; `python -I fonts_fonttools.py file.pdf` |
| `images.mjs` | 2f | `node images.mjs file.pdf` |
| `office_theme.py` | 2g | `python -I office_theme.py file.pptx file.docx [--json]` |
| `scales.mjs` | 3 | `node scales.mjs file.pdf` |

Web measuring on this machine: `CHROME_PATH=$HOME/.cache/ms-playwright/chromium-1243/chrome-linux-arm64/chrome`.
