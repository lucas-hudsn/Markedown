# 06 · State of the art: brand identity and design tokens from websites and documents

Written 2026-11-28 for the Markedown onboarding pipeline (`onboarding/` → `master_brand.json` → DESIGN.md).
All web sources were opened on **2026-11-28** unless a line says otherwise.

**How to read the marks**

- **[V]** verified today from the primary source named in the same line (repo file, registry JSON, vendor docs, arXiv abstract).
- **[L]** taken from the team's earlier research (`261128_Hackathon/research/`, verified there on 2026-11-26/27). Not re-opened today. The note path is given.
- **[U]** uncertain: seen only in a search summary, a third-party write-up, or my own memory. Do not build on it without a check.
- **[I]** my inference or recommendation.

**What this report adds to the earlier dossier.** The dossier already covers Firecrawl `branding`, the colour and font ranking of dembrandt / designlang / brandmd, DTCG 2025.10 syntax, DESIGN.md 0.4.0 and PyMuPDF. I did not repeat that. New here: how the open tools find **logos**, **dark mode**, **components**, **voice**; Brandfetch's new palette / typography / context endpoints; the unreleased DESIGN.md changes on `main`; token-derivation libraries; non-AGPL PDF routes; and four 2026 papers that are not in `research/notes/papers/`.

**Limits of this run.** The Firecrawl MCP allowance was used up (resets 2026-11-29 00:56 UTC), so nothing was scraped through Firecrawl; I used `gh api`, the npm registry, `curl` and web search. No tool was executed on a test site: every accuracy number below is the vendor's or author's own.

---

## (a) Tool comparison

### Website → tokens

| Tool (version, date) | Signals read | How roles are assigned | Logo | Reported accuracy | Licence | Callable from Node/TS today? |
|---|---|---|---|---|---|---|
| **dembrandt** 0.42.0 (npm 2026-11-27) | Playwright computed styles; `:root` custom properties; `document.fonts` and `@font-face`; manifest and meta tags; real hover/focus on a sample; optional crawl and sitemap [V: [README](https://github.com/dembrandt/dembrandt/blob/main/README.md)] | Rule cascade. Primary = fill of the main button (also when painted on a pseudo-element), else best-scored chromatic colour; declared token is a bonus; every pick records the rule and the losers [V: [release v0.41.0](https://github.com/dembrandt/dembrandt/releases/tag/v0.41.0)] [L: `notes/web/dembrandt-release-notes-v0-34-0-v0.md`] | Dedicated extractor (≈50 kB): home-link test, header/footer/sidebar zones, logo-wall guard, inline-SVG serialising, favicon / manifest / og:image fallbacks [V: [logo.ts](https://github.com/dembrandt/dembrandt/blob/main/lib/extractors/logo.ts), [logo-heuristics.ts](https://github.com/dembrandt/dembrandt/blob/main/lib/extractors/logo-heuristics.ts)] | Primary colour 102 of 141 labelled sites (72 %) [V: release v0.41.0]. The usage doc says the optional ONNX model scores 68 % against 32 % for heuristics [V: [docs/usage.md](https://github.com/dembrandt/dembrandt/blob/main/docs/usage.md)]; the two numbers do not agree, and the corpus is not public [U] | MIT | **Yes.** `npx dembrandt URL --json-only --crawl 5 --dark-mode`; package exports `dembrandt/extractors`, `/dtcg-export`, `/markdown`, `/findings`; MCP server `npx -y dembrandt mcp`. Node ≥ 20, needs Playwright Chromium [V: [package.json](https://github.com/dembrandt/dembrandt/blob/main/package.json)] |
| **designlang** 13.4.1 (npm 2026-11-11) | Playwright, up to 5,000 elements; multi-page "site" mode with per-token page coverage [L: `notes/web/designlang-manavarya09-design-extract-extract-a.md`] | Brand score; a CSS variable named brand / primary / accent is the strongest evidence [L: `notes/web/designlang-pr-200-rank-brand-roles-by.md`] | `src/extractors/logo.js` (not re-read) [L] | Primary right on 9 of 17 sites in its own bench (2026-09-15); ranking rewritten since, no re-run [L] | MIT | Yes (npm, MCP) [V: [registry](https://registry.npmjs.org/designlang)] |
| **brandmd** 1.0.1 (npm 2026-11-14) | Playwright at 1440×900 with scroll pass [L: `notes/web/brandmd.md`] | Primary from main solid button, else vividness; tiers by usage share (≥ 0.25 / ≥ 0.05) [L] | none found [L] | none published [L] | MIT | Yes; writes a lint-clean DESIGN.md; exits 2 on thin evidence [L] |
| **@projectwallace/css-analyzer** 10.1.0 (npm 2026-11-26) + **css-design-tokens** 0.12.3 (npm 2026-11-25) | **Static CSS text only**, no rendering. Counts every colour, font size, family, line height, gradient, shadow, radius, duration, easing [V: [css-design-tokens README](https://github.com/projectwallace/css-design-tokens#readme)] | None. Output is frequency: each token carries `usage-count`, the authored string and (for colours) the CSS properties it was used in, inside `$extensions` [V: same] | no | n/a | analyzer MIT; **css-design-tokens EUPL-1.2** (copyleft) [V: [registry](https://registry.npmjs.org/@projectwallace%2Fcss-design-tokens)] | Yes, pure JS: `css_to_tokens(css)` returns DTCG-shaped tokens [V] |
| **CSS Stats** (`cssstats`) | Static CSS statistics | none | no | n/a | MIT | Stale: last push 2023-10-07 [V: [repo](https://github.com/cssstats/cssstats)] |
| **Firecrawl `branding`** (SDK 4.57.0, npm 2026-11-27) | Hosted render + heuristics + LLM; one page per call [L: `notes/web/firecrawl-branding-v2.md`] | Slots `primary/secondary/accent`; `secondary` was a UI neutral on tested sites [L: DOSSIER §01] | candidate → heuristic → LLM; falls back to JSON-LD `Organization.logo`, `apple-touch-icon` [L] | Vendor bench: primary 19/24, logo 103/109, fonts 29/30 [L]. Output changed between runs [L] | API (repo AGPL-3.0). A path search for "branding" in the repo finds only request fixtures, a test page and SDK tests [V: [code search](https://github.com/firecrawl/firecrawl/search?q=branding+in%3Apath)]; the earlier note also found no public implementation [L]. A path search cannot rule out code under another name [U] | Yes, REST or SDK; 1 credit per page [L] |
| **Brandfetch Brand API** (+ `palette=true`, `typography=true`) | Own crawler on the brand's site and social profiles; unknown brands are crawled live [V: [docs, llms-full.txt](https://docs.brandfetch.com/llms-full.txt)] | Base: `accent / dark / light / brand`. With `palette=true`: ranked colours with a `role` (e.g. primary, background), a `context` (identity / interface / both), per-element `usage` counts, the site's own CSS variable names, merged variants, on-pairs with WCAG contrast, light and dark themes, gradients, logo colours. **Returns no `primary` when it cannot defend one** [V: [Color palette](https://docs.brandfetch.com/brand-api/color-palette)] | Logos, symbols, icons in light and dark themes, SVG / PNG / WebP [V] | Coverage (not correctness) on 542 brands: any logo 95 %, dark logo 87.5 %, light logo 58.3 %, symbol 33.4 %, colours 97 % [V: [Coverage and quality](https://docs.brandfetch.com/accuracy/coverage-and-quality)] | Commercial. Free plan 100 brand fetches; `brandfetch.com` itself is free to query; pay-per-request $0.10 [V] | Yes, one GET with a bearer key. Sends the company domain to a third party |
| **Brandfetch Brand Context API** | Same crawl, LLM-written | Returns identity (tagline, mission, tags), positioning (audience segments, products), voice and visual-style summary, up to five competitors; JSON or Markdown [V: [Brand Context API](https://docs.brandfetch.com/brand-context-api/overview)] | n/a | none published [U] | Commercial, same quota | Yes |
| **Context.dev** (was Brand.dev) | "Retrieve Brand" and "Extract Styleguide" endpoints [L: `market/companies/context-dev.md`] | not documented [L] | yes [L] | none found [L] | Commercial | Yes (REST) [L] |
| **Logo.dev** | Logo CDN `img.logo.dev` (size, format, theme) plus a paid Brand / describe endpoint with colours ordered by prominence [U: search summary of [logo.dev docs](https://www.logo.dev/docs)] | prominence order only [U] | yes | none found | Commercial | Yes [U] |
| **Google Stitch** + `stitch-skills` | "Import from website" in the Stitch UI is described only in third-party posts [U]. The official skills repo exists (Apache-2.0, 13.8k stars) [V: [repo](https://github.com/google-labs-code/stitch-skills)]; its extract skill is listed as working from front-end source code, not from a URL [U] | LLM | ? | none | Apache-2.0 (skills) | Skill for agents, not a library [U] |
| **`@google/design.md` CLI** 0.4.0 | Not an extractor: lint, diff, export of a DESIGN.md [L: `notes/rq/parts/RQ05.p6-formats.md`] | n/a | n/a | n/a | Apache-2.0 | Yes, `npx @google/design.md lint` |
| **awesome-design-md** | Hand- and LLM-written DESIGN.md files for well-known brands, 129.5k stars [V: [repo](https://github.com/VoltAgent/awesome-design-md)] | n/a | n/a | not measured | MIT | Reference corpus only |
| **html.to.design** (Figma plugin) | Renders the page inside Figma; an import option creates text styles, colour styles and local variables [U: search summary of [vendor docs](https://html.to.design/docs/import-options/)] | none (names by value) [U] | imports images | none | Commercial plugin | No (Figma UI) |
| **v0 / Lovable / Builder.io** | Lovable's FAQ says it cannot clone a live site directly and works from a screenshot or Figma link [U: [FAQ](https://lovable.dev/faq/capabilities/cloning) via search]. No official URL-to-tokens feature found for v0 or Builder.io [U] | LLM on screenshot | no | none | Commercial | No |
| **Superposition** | not checked [U] | | | | | |

### Documents → tokens

| Tool (version) | What it gives us | Licence | Node? |
|---|---|---|---|
| **MuPDF.js** `mupdf` 1.28.6 (npm 2026-11-09) | Fonts, sizes, fills (current pipeline) | **AGPL-3.0-or-later** [V: [registry](https://registry.npmjs.org/mupdf)] | Yes (in use) |
| **OpenDataLoader PDF** `@opendataloader/pdf` 2.5.24 (npm 2026-11-23) | Deterministic JSON per element with bounding box, heading level, `font`, `font size`, `text color` [V: [README](https://github.com/opendataloader-project/opendataloader-pdf#readme)]. The sample shows `"text color": "[0.0]"`, which looks like native colour components; whether CMYK tuples survive is not tested [U] | Apache-2.0 | Yes, but the wrapper starts a Java 11+ process [V] |
| **pdf.js** `pdfjs-dist` 6.5.438 | Text with font names; operator list with fill colours (already RGB) [I, API not re-read] | Apache-2.0 [V: registry] | Yes |
| **Docling** v2.154.0 (2026-11-26) | Layout, reading order, pictures; **DocumentFigureClassifier-v2.5** labels each picture as one of 26 classes including `logo` (precision 0.928, recall 0.918 on its held-out set) [V: [model card](https://huggingface.co/docling-project/DocumentFigureClassifier-v2.5)] | MIT [V: [repo](https://github.com/docling-project/docling)] | Python; `docling-ts` is a client only [V] |
| **Marker** v2.2.0 (2026-11-12) | PDF → Markdown/JSON | GitHub reports Apache-2.0 [V: [repo](https://github.com/datalab-to/marker)]; model-weight terms not checked [U] | Python |
| **MinerU** 4.2.3 (2026-11-16) | PDF/Office → Markdown/JSON | Custom licence (GitHub: NOASSERTION) [V: [repo](https://github.com/opendatalab/MinerU)] | Python |
| **DocLayout-YOLO** | Layout boxes | AGPL-3.0 [V: [repo](https://github.com/opendatalab/DocLayout-YOLO)] | Python |
| **pdfplumber** | Keeps native `DeviceCMYK` tuples that PyMuPDF converts away [L: DOSSIER §01] | MIT [V] | Python |
| **pptxtojson** 3.0.2 (npm 2026-11-22) | Slides, elements, assets and **themes** as JSON; the author claims about 85 % layout and style fidelity [V: [README](https://github.com/pipipi-pikachu/pptxtojson#readme)] | MIT | Yes |
| **officeparser** 8.9.0 (npm 2026-11-18) | Typed AST for docx / pptx / xlsx / odt / pdf; theme colours not confirmed in the README [U] | MIT [V] | Yes |
| **JSZip + fast-xml-parser** | Direct read of `ppt/theme/theme1.xml` (12 colour slots, major/minor fonts) and `word/theme/theme1.xml`, `word/styles.xml` [L: DOSSIER §01 for the PPTX slots] | MIT [V] | Yes |

No public tool or paper was found that turns a **brand-guideline PDF** into tokens and rules *with a published evaluation*. The arXiv API returned one unrelated hit for "brand guideline(s)" in abstracts [V: [query](https://export.arxiv.org/api/query?search_query=abs:%22brand+guidelines%22)]. Commercial products that claim it (Taste Labs' brand-kit API, brandsystem-mcp's PDF path) are in the earlier notes [L: `notes/web/extract-a-brand-from-a-brand-kit.md`, `notes/web/brandsystem-mcp.md`]. This is a limited search, not proof of absence [U].

---

## (b) Steal list, ranked by expected gain for our pipeline

Effort is for one person who knows `src/lib/webpage.ts` and `src/lib/measure.ts`. "Fills" names the `master_brand.json` field that is `null` today.

| # | Technique | Why it ranks here | Effort | Source |
|---|---|---|---|---|
| 1 | **Logo finder, dembrandt recipe.** Collect `img` / `svg` inside a link to the home page (`/`, the origin, or a locale root like `/de`). Scan header, then sidebar, then footer, with selectors tried in order of authority so a cookie dialog's "header" class cannot win. Reject marks under 24 px on the long edge (measured on the painted box, not the asset). Reject a mark that sits with ≥ 3 sizable marks in one local container (customer wall) unless it is in the header or footer. Reject when the `alt` names another brand. Below the fold, keep only home-linked marks or marks whose `alt` / file name contains the site name. | Fills `assets.logo`, the most visible gap on a slide. All rules are pure functions that can be pasted into our page script. | 3 h | [V] [logo-heuristics.ts](https://github.com/dembrandt/dembrandt/blob/main/lib/extractors/logo-heuristics.ts), [logo.ts](https://github.com/dembrandt/dembrandt/blob/main/lib/extractors/logo.ts) (MIT) |
| 2 | **Make the logo usable offline.** Inline SVG: serialise it, bake the computed `color` into `currentColor`, resolve `var()` fills, and copy `<use href="#id">` sprite targets in. Remote image: take `currentSrc` (after `srcset`), download the bytes once, store them locally. Also sample the solid background behind the logo so we know whether this is the light-background or dark-background variant. | A logo URL that hot-links breaks in a PPTX. The background sample gives a first "use this variant on dark" rule. | 1.5 h | [V] same files, lines 479-540 and 239-256 |
| 3 | **Logo and icon fallback chain.** JSON-LD `Organization.logo` → `apple-touch-icon` → web-app-manifest `icons` → declared `rel=icon` → `og:image` (skip when empty or `/`). Only guess `/favicon.ico` when the page declares no icon. | Cheap, and gives a square mark for small placements. | 1 h | [V] logo.ts lines 904-946; [L] Firecrawl fallback order (`notes/web/firecrawl-branding-v2.md`); [schema.org/logo](https://schema.org/logo); [Google Organization markup](https://developers.google.com/search/docs/appearance/structured-data/organization); [W3C manifest](https://www.w3.org/TR/appmanifest/) |
| 4 | **Declared tokens first.** Read every colour-valued custom property on `:root`, `html`, `body` and theme scopes, resolve `var()` up to three levels, and treat names matching brand / primary / accent as declared roles. Drop framework palette dumps by name (`--color-red-500` …) and status names (error, warning, success …). Map known vocabularies directly: shadcn (`--primary`, `--primary-foreground`, `--background`, `--foreground`, `--radius`, `--chart-1…5`) and Tailwind v4 namespaces (`--color-*`, `--font-*`, `--text-*`, `--radius-*`, `--shadow-*`, `--spacing-*`, `--breakpoint-*`). | Plugs straight into our D = 1.5 "declared" factor, and it is the strongest single signal in two independent open tools. At least 25 % of sites declare no custom property at all, so it is a bonus, not a base. | 2 h | [L] `notes/web/dembrandt-pr-81-stop-framework-defaults-and.md`, `notes/web/designlang-pr-200-rank-brand-roles-by.md`, `notes/web/the-css-selection-2026-project-wallace-css.md`; [V] [Tailwind theme namespaces](https://tailwindcss.com/docs/theme), [shadcn theming](https://ui.shadcn.com/docs/theming) |
| 5 | **Main button decides the primary.** Take the fill of real interactive buttons (visible background or border, sane size, above the fold, not in nav), including a fill painted on `::before` / `::after`; require ≥ 2 sightings. | Moved dembrandt's primary on 9 of 175 sites, 8 of them to the labelled brand colour. Our area-share score under-weights a small CTA. | 1.5 h | [V] [release v0.41.0](https://github.com/dembrandt/dembrandt/releases/tag/v0.41.0), [components.ts](https://github.com/dembrandt/dembrandt/blob/main/lib/extractors/components.ts) |
| 6 | **Dark-mode pass.** Set `data-theme="dark"`, `data-mode="dark"` and classes `dark`, `dark-mode`, `theme-dark` on `html` and `body`, emulate `prefers-color-scheme: dark`, wait until the body background changes (cap ≈ 3 s), then re-measure. Also read `<meta name="theme-color" media="(prefers-color-scheme: dark)">`. | Twenty lines of code; DESIGN.md on `main` now has `colors.light` / `colors.dark` groups to put the result in. | 1 h | [V] [color-scheme.ts](https://github.com/dembrandt/dembrandt/blob/main/lib/extractors/color-scheme.ts), [platform-colors.ts](https://github.com/dembrandt/dembrandt/blob/main/lib/extractors/platform-colors.ts), [spec.md on main](https://github.com/google-labs-code/design.md/blob/main/docs/spec.md) |
| 7 | **Platform colour hints as declared evidence.** `theme-color`, manifest `theme_color` / `background_color` (CDP `Page.getAppManifest`), `mask-icon` `color`, `msapplication-TileColor`. | A brand hex the company typed by hand; 30 minutes. | 0.5 h | [V] platform-colors.ts; [CDP Page domain](https://chromedevtools.github.io/devtools-protocol/tot/Page/); [MDN theme-color](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meta/name/theme-color) |
| 8 | **Voice fragments by role.** Collect a capped set of copy with its role: meta title and description, hero h1, hero body (2), CTA labels (6), nav labels (8), section h2 (8), section ledes (6), form labels, 404 text; skip cookie, consent, chat-widget and screen-reader-only nodes; truncate bodies to 40 words. Hand only these fragments to the local model to label tone adjectives, audience and keywords. | Fills `tone_of_voice`, `target_audience`, `keywords` while keeping "code measures, models label": the model sees measured, role-tagged text and every label can cite its fragments. DESIGN.md `main` has a matching "Voice & Content Strategy" section. | 2 h | [V] [voice.ts](https://github.com/dembrandt/dembrandt/blob/main/lib/extractors/voice.ts); spec.md on main |
| 9 | **Derive what was not observed, and say so.** From one confirmed primary, build a tonal ramp in HCT (Material Color Utilities) or OKLCH (the Radix generator fits to the nearest reference scale by ΔE-OK), and pick the on-colour by contrast (Radix switches to dark text when white on the fill is under APCA Lc 40; DESIGN.md lint checks WCAG 4.5:1). Write `field_status: derived`. | The generation engine replaces a `null` secondary with `#3B82F6`. A derived tint of the real primary is on-brand; a stock blue is not. | 1.5 h | [V] [material-color-utilities](https://github.com/material-foundation/material-color-utilities), [generate-radix-colors.tsx](https://github.com/radix-ui/website/blob/main/components/generate-radix-colors.tsx) (MIT), [Leonardo](https://github.com/adobe/leonardo/tree/main/packages/contrast-colors); [L] lint contrast rule (`notes/rq/parts/RQ05.p6-formats.md`) |
| 10 | **Sample five pages, score by coverage.** Pick pages from header / nav links by URL pattern (brand, press, about, pricing, product …) or `sitemap.xml`; tag each token site-wide / section / page-local by the share of pages that use it. | dembrandt's own docs say several pages give a markedly stronger token set; coverage separates a campaign colour from a brand colour. In our scoring the site stays one source; coverage feeds P. | 2 h | [V] dembrandt README (MCP section); [L] `notes/web/designlang-manavarya09-design-extract-extract-a.md`, `notes/web/watercolor-rayhankhilji-watercolor-url-to-brand.md` |
| 11 | **Real fonts, not declared stacks.** (a) `document.fonts` for loaded faces with family, weight, style; (b) `@font-face` `src` URLs; (c) CDP `CSS.getPlatformFontsForNode` to see which font actually painted a heading, which catches a declared brand font that silently fell back to Arial; (d) open the WOFF2 with `fontkit` for the name table and variable axes; (e) record origin (Google, Adobe, self-hosted) and a licence class, as Brandfetch does. | Tells the slide generator whether it may load the font or must use the stated fallback. | 2 h | [V] [CDP CSS domain](https://chromedevtools.github.io/devtools-protocol/tot/CSS/); [MDN document.fonts](https://developer.mozilla.org/en-US/docs/Web/API/Document/fonts); [Brandfetch Typography](https://docs.brandfetch.com/brand-api/typography) |
| 12 | **Radius, shadow, spacing by frequency on components.** Measure them on detected buttons, inputs, cards and badges, not on every `div`. Report a pill as 9999 px, drop zero shadows, and claim a spacing grid only when ≥ 80 % of values fit it. | Fills `rounded`, elevation and `spacing` with values that are true for the components an agent will draw. | 2 h | [V] [release v0.42.0](https://github.com/dembrandt/dembrandt/releases/tag/v0.42.0), components.ts; [L] `notes/web/brandmd.md` (80 % rule) |
| 13 | **Component detection with states.** Buttons: `button`, `[role=button]`, link-buttons; rank by prominence; dedupe by a visual fingerprint (fill, text colour, radius, padding). Then real hover / focus on a sample, or CDP `CSS.forcePseudoState`. | Gives `components.button-primary` for DESIGN.md. Lower rank because slides need few interactive states. | 3 h | [V] components.ts; README "Limitations"; CDP CSS domain |
| 14 | **Abstain instead of guessing a primary.** Brandfetch returns no `primary` role when it cannot defend one; brandmd exits with code 2 on thin evidence. | We already keep `open_question`; make "no defensible primary" an explicit state the generator must respect. | 0.5 h | [V] [Brandfetch palette](https://docs.brandfetch.com/brand-api/color-palette); [L] `notes/web/brandmd.md` |
| 15 | **Evidence row shape: usage, tokens, variants, context.** Per colour: which element types it paints with counts, the site's own variable names, the merged near-duplicates, and whether it belongs to identity (logo), interface, or both. Add the logo's SVG fill colours as identity evidence. | Makes A/B question text concrete ("used on 14 buttons and in the logo") and separates brand colour from UI colour. | 1.5 h | [V] Brandfetch palette doc; logo.ts lines 974-980 |
| 16 | **Keep consent UI out of the census.** Exclude nodes inside `[class*=cookie]`, `[class*=consent]`, `[id*=cookie]`, `[class*=gdpr]`, chat widgets. Safer than clicking. | Our README says the banner stays on the page; its colours and font currently count. | 1 h | [V] voice.ts exclusion list, [consent.ts](https://github.com/dembrandt/dembrandt/blob/main/lib/extractors/consent.ts) (exists, not read); [L] `notes/web/font-audit-crawler-deterministic-playwright-runt.md` |
| 17 | **PPTX / DOCX theme as declared evidence.** Unzip; read `clrScheme` (12 slots) and `fontScheme` from `theme1.xml`, heading styles from `word/styles.xml`, logo position and size from slide masters. | A company template is the nearest thing to a signed statement of intent, and our output is slides and documents. | 2 h | [L] DOSSIER §01 "PPTX theme"; [V] [pptxtojson](https://github.com/pipipi-pikachu/pptxtojson) |
| 18 | **Logo detection inside PDFs.** Run Docling's figure classifier on every extracted picture; keep those labelled `logo` that repeat at the same position across pages. | Gets a logo from a company that only uploads PDFs. Needs Python on the Spark. | 2-3 h | [V] [DocumentFigureClassifier-v2.5](https://huggingface.co/docling-project/DocumentFigureClassifier-v2.5); repeat-position rule is [I] |
| 19 | **Constrain the vision model to code-made candidates.** Let code propose regions (DOM boxes, PDF blocks) and let the VLM only choose or label among them. | DesignEvo reports F1 0.85 for UI-group recovery with this design and shows the constraint matters in ablation. It is our "models only label" rule with a number behind it. | 0 h (design rule) | [V] [arXiv 2611.32020](https://arxiv.org/abs/2611.32020) |
| 20 | **Static-CSS second opinion.** Run css-analyzer over the downloaded stylesheets to see tokens that never rendered at 1440 px (hover, dark theme, mobile breakpoints). | Cheap cross-check; also works when a site blocks headless Chrome. | 1 h | [V] [css-analyzer](https://github.com/projectwallace/css-analyzer) (MIT) |
| 21 | **A ten-site golden set.** Score primary colour (ΔE00 against a hand label), body font, logo found, and compare with dembrandt on the same sites. | Every open tool that improved did so against labels: dembrandt 141, designlang 17, brandsystem-mcp 29. | 2 h | [V] release v0.41.0; [L] designlang and brandsystem-mcp notes |
| 22 | **Type-scale fitting.** Fit measured heading sizes to a modular ratio (least squares on log size); state a ratio only when the residual is small, otherwise keep the raw sizes. | Lets the generator make an `h3` we never observed. | 1 h | [I], modelled on brandmd's "claim a grid only at ≥ 80 % coverage" [L] |

---

## (c) Libraries to add

| npm name (latest, date) | Licence | Use it for | Mark |
|---|---|---|---|
| `dembrandt` 0.42.0 (2026-11-27) | MIT | Second-opinion extractor, or copy the logo / voice / dark-mode functions with attribution | [V] |
| `@material/material-color-utilities` 0.4.0 (2026-01-21) | Apache-2.0 | HCT tonal palettes, schemes from one source colour, contrast-aware roles; also `quantize` + `score` to pick a theme colour from an image | [V: [registry](https://registry.npmjs.org/@material%2Fmaterial-color-utilities), [README](https://github.com/material-foundation/material-color-utilities)] |
| `colorjs.io` 0.7.1 (2026-07-24) | MIT | OKLCH maths, `deltaEOK`, ΔE2000, gamut mapping, contrast in WCAG 2.1 and APCA; what the Radix generator uses | [V: [contrast docs](https://colorjs.io/docs/contrast), radix source] |
| `culori` 4.0.2 (2025-06-27) | MIT | Smaller alternative: `wcagContrast`, `differenceCiede2000`, `clampChroma`, `toGamut`, `nearest` | [V: [API](https://culorijs.org/api/)] |
| `@adobe/leonardo-contrast-colors` 1.1.0 (2026-02-18) | Apache-2.0 | Generate a colour at an exact target contrast ratio against a background (e.g. ratios 3 and 4.5). APCA option exists in the type definitions but I did not read its semantics | [V: [README](https://github.com/adobe/leonardo/tree/main/packages/contrast-colors)] / [U] for APCA |
| `@radix-ui/colors` 3.0.0 + `bezier-easing` 3.2.0 | MIT | Reference scales if we port the Radix custom-palette algorithm | [V] |
| `@projectwallace/css-analyzer` 10.1.0 (2026-11-26) | MIT | Static CSS census | [V] |
| `fontkit` 3.0.0 (2026-11-11) | MIT | Real family name, weight class and variable axes from WOFF2 / TTF / PDF-embedded fonts | [V: registry]; API use is [I] |
| `jszip` 3.10.2 + `fast-xml-parser` 5.12.1 | MIT (JSZip dual MIT / GPL) | PPTX / DOCX theme XML | [V] |
| `pptxtojson` 3.0.2 (2026-11-22) | MIT | Higher-level PPTX read including themes | [V] |
| `@opendataloader/pdf` 2.5.24 (2026-11-23) | Apache-2.0 | Non-AGPL PDF route with font, size and text colour per element; needs Java 11+ | [V] |
| `pdfjs-dist` 6.5.438 (2026-11-01) | Apache-2.0 | Pure-JS non-AGPL fallback | [V: registry] |
| `metascraper` + `metascraper-logo-favicon` 5.58.10 (2026-11-26) | MIT | Ready-made Open Graph / JSON-LD / favicon fallback if we do not write item 3 ourselves | [V: registry]; behaviour not tested [U] |
| `svgo` 4.1.0 | MIT | Clean serialised inline SVG logos | [V: registry] |
| `@terrazzo/cli` 2.11.0 (2026-11-27) | MIT | DTCG 2025.10 validation and build, including resolvers | [V: registry]; [L] feature list |
| `@google/design.md` 0.4.0 (2026-07-27) | Apache-2.0 (repo) | Lint gate for our DESIGN.md | [V] |

**Do not add without a decision**

- `apca-w3` 0.1.9: the licence limits use to web content and adds trademark and compliance conditions [V: [LICENSE.md](https://github.com/Myndex/apca-w3/blob/master/LICENSE.md)]. Our output is slides and PDFs. Use WCAG 2 ratios as the gate; if APCA is wanted as a hint, take it from colorjs.io and ask before shipping [I].
- `@projectwallace/css-design-tokens`: EUPL-1.2, a copyleft licence [V]. Use the MIT analyzer and write the DTCG mapping ourselves.
- `mupdf` (already in use): AGPL-3.0-or-later [V]. Items above give two exits.
- `potrace` (npm): GPL-2.0 [V: registry].

---

## (d) What the best tools still get wrong (our opening)

1. **The primary colour is wrong about one time in four.** dembrandt 102 of 141 [V]; designlang 9 of 17, Firecrawl's vendor bench 19 of 24, and eight brand endpoints gave four different main colours for one site [L: DOSSIER §01]. None of them asks a person. Our A/B question is the missing step.
2. **One source type each.** Every tool above reads websites only. None merges a website, a brand-guide PDF and a slide template with different authority, and none handles "the PDF says one blue, the site shows another". brandsystem-mcp has a precedence list but asks free-text questions [L].
3. **Self-reported confidence does not track errors.** Firecrawl reported 0.98 with a wrong `secondary` [L]. Brandfetch's abstention is the only honest design found [V].
4. **Roles past the primary are guesses.** `secondary` is often a UI neutral [L]. Brandfetch's `context: identity | interface` split is the best public idea [V]; nobody links it to a guideline's own palette names.
5. **Screen-only.** DESIGN.md accepts px, em and rem only; a request for pt and mm was closed as not planned [L: `notes/web/google-labs-code-design-md-issue-162.md`]. Extractors drop CMYK and spot colours [L]. For slides and documents this is the core case. Keeping `pt`, the native colour space and page-layout preferences in `master_brand.json` is something no competitor has.
6. **Logos without rules.** Tools return a file. None returns clear space, minimum size, placement, or which variant goes on which background. Light-theme logos exist for only 58 % of Brandfetch's sample [V]. dembrandt's background sampling [V] is a start we can turn into a rule.
7. **Dark mode and states are opt-in or sampled.** dembrandt needs a flag for dark mode, samples hover and focus, and cannot read canvas sites [V: README "Limitations"].
8. **Tone is an LLM paragraph without evidence.** Firecrawl `personality` and Brandfetch Context return summaries [V/L]. Role-tagged fragments plus a confirmed rule with a good and a bad example is stronger and fits our existing rule format.
9. **Merging is coarse.** Open tools merge colours at ΔE ≈ 15 [L]; ours merges at 2 and links at 5.
10. **DESIGN.md in the wild is weak.** 43.2 % of files with components fail 4.5:1 on their own tokens; 53.3 % are byte copies [L: `notes/papers/2611.17713.md`]. A file that passes lint, passes contrast and carries provenance is already above the median.
11. **Vision models cannot do the measuring.** Best font-family naming 0.42 on slides and 23.7 % on a font benchmark; hex error 1.46 to 3.37 ΔE00 [L: `notes/papers/2510.22045.md`, DOSSIER §01]. ColorBench finds colour understanding neglected across 32 VLMs [V: [arXiv 2504.10514](https://arxiv.org/abs/2504.10514)].

---

## (e) Standards

**W3C Design Tokens Community Group (DTCG)**

- Stable version **2025.10**: Format, Color and Resolver modules, published as Final Community Group Reports on 2025-10-28. It is not a W3C Recommendation [V: [format](https://www.designtokens.org/tr/2025.10/format/), [color](https://www.designtokens.org/tr/2025.10/color/), [resolver](https://www.designtokens.org/tr/2025.10/resolver/) all return 200; status text from the [W3C copy](https://www.w3.org/community/reports/design-tokens/CG-FINAL-resolver-20251028/) via search].
- **No newer version exists.** The spec repo has no releases; commits since the stable cut are a bundled JSON schema (June 2026), a test-suite package (#413, 2026-09-08) and a MAY/MUST fix for JSON Pointer (#442) [V: `gh api repos/design-tokens/community-group/commits`, [repo](https://github.com/design-tokens/community-group)].
- Syntax details (13 `$type`s, colour as `{colorSpace, components, alpha, hex}`, dimension as `{value, unit}` with px / rem, `$extensions` with reverse-domain keys, resolver sets / modifiers, `version: "2025.10"`) are in [L: `notes/rq/parts/RQ05.p6-dtcg.md`].

**Tooling**

| Tool | State | Mark |
|---|---|---|
| Style Dictionary **5.8.0** (2026-11-03) | 2025.10 colour objects since 5.3.0, dimension 5.4.0, duration 5.7.0; no resolver; drops `$extensions` of an overridden `include` token | version [V: registry]; rest [L] |
| Terrazzo `@terrazzo/cli` **2.11.0** (2026-11-27) | Full 2025.10 including resolvers and JSON `$ref` | version [V]; rest [L] |
| Tokens Studio `@tokens-studio/sd-transforms` **2.0.3** (2025-12-10) | Plugin's "DTCG" mode means `$value` / `$type` keys; 2025.10 colour objects not documented | version [V]; rest [L] |
| Figma native variables import / export | Accepts DTCG JSON; sRGB and HSL only; px only; one mode per file | [L]. Forum users report that export omits descriptions and that other tools' JSON fails to re-import [U: [forum](https://forum.figma.com/ask-the-community-7/native-variable-export-feature-47831)] |
| dembrandt `--dtcg`, css-design-tokens | Emit DTCG with their own `$extensions` (`com.projectwallace.usage-count` …) | [V] |

**`@google/design.md`**

- npm `latest` is still **0.4.0** (2026-07-27); no other dist-tag [V: [registry](https://registry.npmjs.org/@google%2Fdesign.md)].
- `main` is at **0.4.1**: a "release: 0.4.1" commit on 2026-11-06 with no npm publish and no GitHub release [V: [package.json](https://github.com/google-labs-code/design.md/blob/main/packages/cli/package.json), [commits](https://github.com/google-labs-code/design.md/commits/main)].
- Changes on `main` since 0.4.0 [V: commit list and [docs/spec.md](https://github.com/google-labs-code/design.md/blob/main/docs/spec.md)]:
  - zod v3 → v4 (#184, #185). The earlier zod conflict with our app goes away once 0.4.1 ships.
  - DTCG export now emits `lineHeight` and `letterSpacing` for typography (#177).
  - YAML code blocks may be interleaved with prose (#178, 2026-10-16).
  - New section **Motion & Micro-interaction** with a `motion` token group (#182, 2026-11-17).
  - New prose section **Voice & Content Strategy**: tone, capitalisation, terminology, button labels, empty and error states, number and date formats (#183, 2026-11-17).
  - **External `@`-references** in prose (`@components/button.html#id`), resolved from the DESIGN.md folder, checked by `broken-ref` (#180, 2026-11-18).
  - **Grouped tokens** in colors, typography, rounded and spacing: nested sub-maps such as `colors.light.surface` / `colors.dark.surface` and breakpoint groups `sm` / `md` / `lg` / `xl`, flattened to dot paths, up to 20 levels; a flat and a grouped key that collide is an error (#179, 2026-11-18).
  - Section order is now: Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Motion, Voice & Content Strategy, Components, Do's and Don'ts. The spec still labels itself `version: alpha`.
- [I] Write DESIGN.md so that it lints clean on 0.4.0 (flat keys, no `motion`), and put voice under a "Voice & Content Strategy" heading. How 0.4.0 treats that heading and grouped keys is untested [U]; run `npx @google/design.md@0.4.0 lint` on one sample before relying on it.

---

## Academic work 2024-2026 not yet in `research/notes/papers/`

| Paper | What it shows | Metric | Mark |
|---|---|---|---|
| **DesignEvo** (arXiv 2611.32020, 2026-11-24) | Recovers the design system a repo actually implements from screenshots, DOM, geometry and style values; VLM judgments limited to program-generated regions; 10 repos, 3,478 annotated UI groups | Group-recovery F1 0.85; lifecycle accuracy 0.84 vs 0.71 baseline | [V: [abstract](https://arxiv.org/abs/2611.32020)] |
| **GUIDE** (arXiv 2609.21285, 2026-09-18) | Designers correct generated UIs; edits train an adaptive conformance score. In a study with 12 practitioners, aligned outputs were preferred over a baseline that used exemplars and a model-written design.md | Pairwise preference; scoring model vs LLM judges | [V: [abstract](https://arxiv.org/abs/2609.21285)] |
| **Marketing-Bench** (arXiv 2611.32012, 2026-11-24) | Detect and repair planted brand anomalies in web content across factuality, consistency, coherence, structure, brand voice | Share of issues fixed: mean 53.1 %, best model 74.8 % | [V: [abstract](https://arxiv.org/abs/2611.32012)] |
| **TaoD2C-Bench** (arXiv 2610.10374, 2026-10-07) | 2,861 production designs, 97,652 annotations separating required constraints from free choices (component, group, alignment, position) | Requirement satisfaction, not pixel match | [V: [abstract](https://arxiv.org/abs/2610.10374)] |
| **ColorBench** (arXiv 2504.10514) | 32 VLMs on colour perception, reasoning and robustness; gaps between models are small | Task accuracy | [V: [abstract](https://arxiv.org/abs/2504.10514)] |
| **GenColorBench** (arXiv 2510.20586) | 44K prompts, 400+ colours including numeric values, for text-to-image colour precision | Perceptual and automated colour match | [V: [abstract](https://arxiv.org/abs/2510.20586)] |
| **BannerAgency** (arXiv 2503.11060) | Agents build editable banners from a brand identity; BannerRequest400 with 100 logos | Benchmark-specific | [V: [abstract](https://arxiv.org/abs/2503.11060)] |
| **DesignRepair** (arXiv 2411.01606) | Material Design guidelines encoded as a knowledge base; Playwright page analysis plus LLM repair | Issue detection and fix rate | [V: [abstract](https://arxiv.org/abs/2411.01606)] |
| **Design2Code** (arXiv 2403.03163) | 484 real pages; fine-grained metrics including a text-colour score by CIEDE2000 | The metric list is from memory, not re-read | [V: [abstract](https://arxiv.org/abs/2403.03163)] / [U] for the metric list |

**Metrics the field uses for extraction quality** [I, summarising the rows above and the local notes]: ΔE00 to a labelled hex for colours; exact or normalised family match for fonts; "role right on n of m labelled sites" for primary / secondary; F1 for component or group recovery; lint pass rate and contrast pass rate for spec files; field coverage for data vendors. Nobody reports role accuracy beyond the primary, or accuracy on documents.

---

## Open points and unverified claims

- dembrandt accuracy: 72 % (release notes) and "68 % vs 32 %" (usage doc) cannot both describe the current heuristic. The 141 labels are not published. Run it on our own golden set before trusting either number.
- OpenDataLoader: whether `text color` keeps CMYK components, and its speed with the Java start-up cost, are untested.
- Leonardo's APCA mode, officeparser's theme output, metascraper's logo pick, Marker's model licence: not read in detail.
- Stitch "import from website", html.to.design variables, Lovable / v0 / Builder.io, Logo.dev: search summaries only.
- Superposition was not checked.
- Brandfetch numbers are coverage, not correctness, and are the vendor's own.
- The Figma help article on native DTCG import was not re-opened today; the earlier note has no article date.
- Nothing here was run against telli.com or any other site today.
