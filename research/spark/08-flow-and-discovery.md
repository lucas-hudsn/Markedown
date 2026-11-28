# 08 · Onboarding flow: source discovery, questions, trust, proof

Research for the `onboarding/` app, 28 Nov 2026. Scope: the *process* side — how sources are found and how few, how good the questions to the human are. Nothing in the repo was changed; no model on the Spark was called; Tavily was **not** called (no key in this session, and the keyless daily cap belongs to the demo).

**How to read the labels**

| Label | Meaning |
|---|---|
| **[V]** | Verified today on the cited page (I fetched it). |
| **[T]** | Tested by hand today with a small capped probe (21 requests per site, 0.25 s apart, 1.5 MB read cap, no files downloaded). |
| **[S]** | Reported by one of two research sub-agents that fetched the cited page through a fetch-and-extract tool. Wording is paraphrased; I did not re-read these pages. |
| **[C]** | Read in this repo's code. |
| **[E]** | My estimate or design proposal. Not measured. |

---

## 0. The six findings that matter most

1. **One URL is enough to find brand truth for most companies, in under 10 requests.** In the 5-company test the fixed probe found a guideline-grade source for 3 of 5 (one of them behind a login), a press/newsroom hub for 4 of 5, a logo candidate for 5 of 5 [T]. The two that had no public guideline (a Mittelstand manufacturer, a retailer) are exactly the companies that need the PDF upload path — discovery should say so instead of failing silently.
2. **The app can already ingest a list of sources in one go** — `ingestExample()` in `engine.ts` loops over `{url|file}[]`, registers each and analyses once [C]. Discovery only has to *produce that list*. That makes a "lite" version a 2–3 hour job.
3. **Today nothing can be confirmed unless sources disagree.** Questions come only from conflicts; an uncontested token stays `derived` forever and there is no click that confirms it [C]. A one-URL onboarding therefore ends with zero confirmed values and zero rules. A batch "looks right" confirm fixes this with one click.
4. **Questions are asked in generation order, with no cap.** `session.questions.find(q => q.status === "open")` takes the first one [C]; `ONBOARDING_RULES.md` E2 asks for impact × uncertainty and a maximum of 10. For a 3-minute demo the budget should be **1 batch confirm + at most 2 questions**.
5. **Every competitor that imports a brand takes one source per run and shows no provenance** [S]. Bolt's own best-practice page warns that conflicting sources (two fonts for one role) degrade the result [S] — it warns; it does not ask. Evidence + disagreement questions + rules with examples is a real gap in the market.
6. **A rendered sample is the cheapest trust device.** v0, Bolt, Jasper, Writer, Figma Make and Beautiful.ai all end onboarding on a proof artefact [S]. One React component (`BrandTheme` in, mini slide out) serves three jobs here: A/B previews, the "looks right" fast path, and the final proof with click-to-correct.

---

## 1. Automatic source discovery from one URL or company name

### 1.1 Test on five real companies [T]

Probe per site: `robots.txt` → first sitemap → homepage (raw HTML: anchors, `<head>` metadata) → first stylesheet → one random-path control request → 10 path guesses (`/brand /press /presse /media /newsroom /brand-assets /press-kit /design /styleguide /downloads`) → 6 sub-domain guesses (`brand. design. press. newsroom. media. styleguide.`). 21 requests each. Then one fetch of each hub found, and one web search for the three companies where the probe found no guideline.

| Company (kind) | What the probe found | Request # of first useful hit | What it missed / traps |
|---|---|---|---|
| **Linear** (SaaS startup, `linear.app`) | `/brand` in the sitemap *and* as footer link "Brand". The page has a brand-assets ZIP link and 2 hex codes in visible text. `<head>`: `theme-color #08090a`, web manifest, preloaded `InterVariable.woff2`, favicon SVG. Homepage links to its GitHub org. | #2 (sitemap) | **Soft 404**: a random path returns HTTP 200, so 8 of 10 path guesses "hit" until compared with the control. CSS is split into 46 chunks; the first one is 1.5 kB and useless → use computed styles, not stylesheet parsing. |
| **ebm-papst** (German Mittelstand manufacturer) | No public brand page. `/presse` redirects to the newsroom; homepage anchors "Presse", "Newsroom", "Downloads". Two logo SVGs in the header markup; `og:image` is the logo box. Wikidata has a logo file (P154). | #3 (homepage anchor) | The media centre renders by script: 0 asset links in raw HTML. First stylesheet declares `--primary: #007bff` — **the Bootstrap default blue, not the brand colour**. `robots.txt` has 842 Disallow lines. One web search found a public "Werbemittel-Leitfaden 2025" PDF on a `ci-shop.` sub-domain (the nearest thing to a guideline) which the crawl never reached; the search summary also mentions an internal brand portal (not verified). |
| **Deutsche Telekom** (enterprise with brand portal) | `brand.telekom.com` exists and redirects to `/auth/` (**login-gated**). `design.telekom.com` redirects to the public `telekom.design`. Homepage: 59 keyword anchors — Newsroom → Mediencenter → Medienmappen, a "Logo und Konzernzentrale" photo page, a "Marke" topic hub, investor-relations downloads. | #3 for newsroom, #16–17 for the portal (sub-domain guesses) | The public open-source design system (`github.com/telekom/scale`, tokens in `@telekom/design-tokens`) [V] was found by neither probe nor my one search; a public colour tool on `brand-dialog.telekom.com` came only from search. Unauthenticated GitHub API answered 403 from this network. |
| **dm-drogerie markt** (retailer, `dm.de`) | Homepage is an 11 kB app shell with **0 anchors** in raw HTML. But `<head>` links `assets.dm.de/design-system/16.7.0/theme.min.css`: **168 named colour custom properties** (`--color-bg-button-primary-active` …) and `--font-family-primary-main: dmbrand`; two `DMBrand-*.woff2` preloads. `/presse` and `newsroom.dm.de` both resolve to the newsroom. | #3 (head metadata), #8 (newsroom) | Soft 404 on every path. Newsroom is script-rendered too. Search found no brand page, only the newsroom, a Mynewsdesk gallery and third-party logo sites. Wikidata returns **two** logos, one of them the pre-2000 logo. |
| **Bundesregierung** (public-sector body) | `styleguide.bundesregierung.de` → a complete public corporate-design guide. Its colour page has **88 distinct hex codes in visible text**; its download page has 139 file links (font ZIPs, PDFs). Main site CSS declares `BundesSansWeb`, `BundesSerifWeb`. | #21 (last sub-domain guess) | Not linked from the homepage; the sitemap is a nested index. Found only because `styleguide.` was on the guess list. `og:image` is a news photo, not a logo. |

**Scoreboard [T]:** guideline-grade source 3/5 (Linear, Bundesregierung public; Telekom gated + public design system elsewhere) · press/newsroom hub 4/5 · logo candidate 5/5 · font family from raw `<head>`/first CSS 3/5 · named colour tokens in a stylesheet 2/5, one of them a framework default.

**Lessons that change the design:**

- **Order matters more than breadth.** Reordered as *homepage → sub-domain HEADs → sitemap → paths*, every first hit above lands within 9 requests [E from the table].
- **Always send one control request.** 2 of 5 sites answer 200 for any path [T]. Compare status, final URL and body length with the control.
- **Raw HTML is not enough.** 2 of 5 key pages were script-rendered [T]. The app already opens pages in headless Chrome (`webpage.ts`); link and `<head>` collection belongs in that same page script.
- **Path-keyword matching on sitemaps over-fires.** 1,300 of 1,947 URLs (ebm-papst) and 4,316 of 4,574 (Telekom) matched because every news article sits under `/newsroom/` [T]. Rank hubs: ≤ 3 path segments, no `/20\d\d/`, one per first-two-segments.
- **A named CSS variable is not a declaration.** `--primary: #007bff` is Bootstrap [T]. Keep D = 1.0 for stylesheet variables and block known framework defaults (see 1.4).
- **Search finds what crawling cannot** (PDFs on odd sub-domains, hosted portals) and **crawling finds what search does not** (the styleguide sub-domain, the token stylesheet). Use both; they cost 1 Tavily credit and ~10 requests.

### 1.2 Crawler plan

All steps are deterministic code. The only model call is the existing page labeller, and step 4 below removes most of those.

```
input: company name or URL
 0 resolve domain     user URL, else top own-domain result of the existing Tavily search;
                      cross-check with Wikidata "official website" (P856)
 1 homepage in Chrome reuse measureUrl(); extend COLLECT_SCRIPT to also return
                      a[href]+text, <link rel=icon|manifest|stylesheet|preload as=font>,
                      <meta theme-color|og:image>, JSON-LD "logo", header <img|svg> with "logo",
                      document.fonts families, links to github.com / *.frontify.com / *.zeroheight.com ...
 2 cheap HEADs        robots.txt · control path · sub-domains (brand design styleguide press newsroom
 (parallel, ≤ 12)     media brandportal markenportal ci) · sitemap(s), capped at 2 MB
 3 candidates         anchors + sitemap URLs + sub-domains scored by URL pattern and link text
                      (EN/DE list below); PDFs collected, never fetched yet
 4 label by rule      path matches brand|styleguide|design AND page states ≥ 3 hex codes → "brand-guideline"
                      own domain otherwise → "website"; .pdf → vision label as today
 5 Tavily (optional)  1 search (include_domains mode "prefer") + 1 map (select_paths) — fills gaps
 6 show the list      one card: sources with authority badge, gated ones greyed, big files unticked
                      → ONE click "Use these" → existing ingest loop → analyse once
```

Link-text and path vocabulary [E]: `brand, brand assets, brand guidelines, brand center, media kit, press kit, press, newsroom, logo, downloads, design system, styleguide, identity` · `Marke, Markenportal, Markenauftritt, Corporate Design, CD-Manual, CI, Styleguide, Gestaltungsrichtlinien, Presse, Pressekit, Pressemappe, Medienmappe, Mediathek, Bildmaterial, Logo-Download, Downloads, Geschäftsbericht`.

Hosted-portal patterns to recognise in links and search results [E]: `*.frontify.com`, `brandfolder.com/*`, `*.bynder.com`, `brandpad.io/*`, `*.zeroheight.com`, `*.notion.site`, `*.gitbook.io`, `storybook.*`, `*.chromatic.com`, `/storybook/`, `*.github.io/*`.

### 1.3 Where brand truth lives: hit rate, authority, notes

Hit rates are **my estimates [E]** for German/European B2B companies unless a test count is given. A is the pipeline's authority factor (0.9 guideline · 0.5 website · 0.4 other documents today).

| Source | How to find it | Expected hit rate | A | Legal / politeness / traps |
|---|---|---|---|---|
| Public brand or guideline page on own domain (`/brand`, `/brand-assets`, `styleguide.<domain>`) | homepage footer anchor, sitemap, sub-domain HEAD | SaaS 50–60 %, enterprise ~40 % public, public sector ~50 %, Mittelstand 5–10 % [E]; test 3/5 | **0.9** when it states values in writing, else 0.7 | Highest value per request. Its own UI styling is noise — already handled by N = 0.8 [C]. |
| Login-gated portal (Frontify, Bynder, own SSO) | sub-domain HEAD → redirect to `/auth`, `/login`, SSO host | ~30 % of enterprises [E]; test 1/5 | — | Never try to pass a login. Turn it into a **known gap with an instruction**: "Your portal needs a login. Export the guideline as PDF and drop it here." |
| Public design-system site (Storybook, zeroheight, GitHub Pages) | homepage/GitHub links, search | 10–15 % overall, higher for software firms [E] | 0.7 | Describes the *product UI*, not letters or slides. Scope its tokens to `medium: web`. |
| Press / newsroom page | anchor "Presse/Press/Newsroom", `/presse` redirect | 70–80 % [E]; test 4/5 | 0.6 for official logo files, 0.4 for press PDFs | Gives logo files, boilerplate ("About …") and press PDFs. Press photos carry media-use licences — never reuse them in generated artefacts. |
| Press-kit ZIP | link ending `.zip` on brand/press page | ~25 % [E]; test 1/5 | 0.8 for the logo files inside | HEAD first for size; untick by default above 25 MB; unpack into an empty folder; take only SVG/PNG/PDF. |
| Linked PDFs (annual report, product sheets, terms, white papers) | anchors and sitemap `.pdf`, investor-relations page, search | ≥ 1 PDF within two clicks ~80 % [E]; test 4/5 (two only via search) | 0.4 (keep) | Measure the first 10 pages only. Terms and legal PDFs are poor brand evidence (often Word defaults) — the README's own real-brand test used two of them [C]; give them role weight but expect questions. |
| Homepage computed styles | already built (`webpage.ts`) | ~100 % | 0.5 | Cookie banner is measured too [C]; down-weight fixed-position overlays. |
| Stylesheet colour variables / design-system CSS | `<link rel=stylesheet>` whose URL or variable names contain `theme`, `token`, `design-system` | named variables on 40–50 % of modern sites [E]; test 2/5, 1 false | 0.5, **D = 1.0** | A variable name is a *role hint*, not a written declaration. Block framework defaults (1.4). |
| `@font-face`, font preloads, `document.fonts` | page script | 85 % raw [E] (test 3/5); ~100 % through Chrome | 0.5 | Record the family name only. **Never download or re-host font files** — even where a site offers them (the federal style guide offers font ZIPs), the licence is for the owner's use. |
| Google Fonts link | `fonts.googleapis.com/css2?family=` in the page | 20–25 % of sites [E]; test 0/5 | 0.5 | Useful for the proof render: these families can be loaded legally for the preview. |
| `theme-color`, web manifest | `<head>` | 35–40 % [E]; test 1/5 and 2/5 | 0.3 | Often plain black or white. Tie-break evidence only. |
| Logo: header SVG, favicon SVG, apple-touch-icon, JSON-LD `logo`, `og:image` | page script | some candidate ~95 % [E]; test 5/5 icons, 2/5 header SVG file, 0/5 JSON-LD | 0.5 header SVG · 0.3 favicon · 0.2 `og:image` | `og:image` is often a photo. Logos are trademarks: store locally for the owner's own documents; for third-party demo brands keep files out of the repo (already the README's rule [C]). |
| Wikidata / Wikimedia Commons logo (P154) | `wbsearchentities` → `wbgetclaims` — 2 requests | 60–70 % of companies with a Wikipedia article, < 10 % of small firms [E]; test 3/3 | 0.3 | May be historic: take the preferred-rank statement without an end date. Check the Commons licence tag before showing it. |
| GitHub org (token repos, `tailwind.config.*`, `*.tokens.json`) | homepage link, then repo names matching `token\|design\|brand\|theme\|ui` | org linked ~50 % of SaaS, token repo 10–15 % [E] | 0.6 tokens repo · 0.5 Tailwind config | Unauthenticated API answered 403 here [T] — use a token or skip. A code licence usually excludes brand assets (Telekom's repo says so [V]). |
| Slide decks (investor relations, SlideShare, Speaker Deck) | IR page anchors; search with `include_domains` | ~70 % of listed companies, ~15 % of SMEs [E] | 0.4 | Worth it: "presentation" is in every company's core document plan [C], and decks are the only public source of slide layout. |
| LinkedIn / social avatars | homepage social links | link present ~90 % [E]; test 4/5 | 0.2 | **Do not scrape LinkedIn** (terms of use, bot blocks). Keep the links as identity cross-check only. |
| Third-party logo sites, brand-from-domain APIs | search results | high coverage (Brandfetch self-reports colours for 97 % of core and ~80 % of long-tail brands [S]) | 0.2 | Not the owner's source; sends the domain to another vendor. Put aggregator hosts on the search `exclude_domains` list. |

Proposed additions to the authority table in `analyze.ts` [E]: `design-system` 0.7, `press-asset` 0.6, `third-party` 0.2–0.3. Everything else stays.

### 1.4 Traps to code for

- Soft 404 control (above).
- Framework default colours never count as brand evidence when they appear only as a variable: Bootstrap `#007BFF #0D6EFD #6C757D`, Tailwind `#3B82F6 #6366F1`, browser link blue `#0000EE` (the README's specimen already plants this one [C]), Material `#6200EE #1976D2` [E].
- Historic logos on Wikidata; news photos as `og:image`.
- A gated portal is a *finding*, not an error.
- Cap per onboarding: ≤ 25 requests per host, ≤ 1 request/s per host after the parallel HEAD burst, ≤ 40 MB total, PDFs ≤ 10 pages measured [E].

### 1.5 Politeness and law (not legal advice)

- **robots.txt**: fetch it first and skip disallowed paths for user-agent `*`; honour `Crawl-delay`. Send an honest user-agent with a contact address.
- **Tavily**: its best-practice page recommends respecting robots.txt and handling rate limits; its search crawler does not advertise a distinct user-agent [V via search summary of docs.tavily.com/documentation/search-crawler — I did not open the page]. Whether Map/Crawl enforce robots.txt themselves is **not stated** on the endpoint pages [V].
- **Copyright**: measuring colours and font names is extracting facts. Downloaded PDFs, logos and images are works: keep them in `.data/`, never in the repo, delete with the session. German law has a text-and-data-mining exception with a machine-readable opt-out (§ 44b UrhG) — from memory, not checked today [E].
- **Onboarding your own brand is the easy case.** The risk sits in demoing on someone else's brand: use the built-in specimen or a brand whose owner is in the room.

### 1.6 What Tavily offers today, and how to use it

| Endpoint | Useful parameters | Cost | Use here |
|---|---|---|---|
| `POST /search` [V](https://docs.tavily.com/documentation/api-reference/endpoint/search) | `include_domains` (≤ 300), `include_domains_mode: restrict\|prefer`, `exclude_domains` (≤ 150), `exact_match` (quoted phrases), `max_results` 0–20, `country`, `language` | 1 credit basic, 2 advanced | Finding guideline PDFs and hosted portals off the main domain. |
| `POST /map` [V](https://docs.tavily.com/documentation/api-reference/endpoint/map) | `max_depth` 1–5, `max_breadth` 1–500, `limit`, `select_paths` / `exclude_paths` (regex), `select_domains`, `allow_external` (default true), `timeout` 10–150 s | 1 credit per 10 pages; 2 with `instructions` | URL list of a script-rendered site without launching Chrome per page. |
| `POST /crawl` [V](https://docs.tavily.com/documentation/api-reference/endpoint/crawl) | as map, plus `extract_depth`, `format`, `include_images`, `include_favicon` | map + extract (≈ 3 credits per 10 pages basic) [V](https://docs.tavily.com/documentation/api-credits) | Not needed: we measure with our own Chrome; text alone is not evidence. |
| `POST /extract` | already used in `tavily.ts` [C] | 1 credit per 5 URLs | Mission/about text when Chrome fails. |

- **`site:` queries**: the search reference documents no `site:` or `filetype:` operator [V]. Put the domain in `include_domains`. Use mode `prefer`, not `restrict`, so that `brand.<other-host>` and Frontify-style portals still surface.
- Free plan: 1,000 credits per month [V]. Budget per onboarding ≈ 1 (existing company search) + 1 (source search) + 6 (map, 60 pages) + 1 (extract) = **9 credits → ~110 onboardings a month** [computed]. The keyless mode the code falls back to [C] is not described on the credits page.
- Both calls below are **untested** (see top).

```jsonc
// 1 credit — off-domain guideline sources
POST https://api.tavily.com/search
{ "query": "\"<Company>\" brand guidelines OR Markenportal OR \"Corporate Design\" OR Styleguide OR \"press kit\" OR Logo-Download",
  "search_depth": "basic", "max_results": 8,
  "include_domains": ["<domain>"], "include_domains_mode": "prefer",
  "exclude_domains": ["logotyp.us", "cdnlogo.com", "vectorseek.com", "logokit.com", "seeklogo.com", "brandfetch.com"] }

// ~6 credits — hub URLs of a script-rendered site
POST https://api.tavily.com/map
{ "url": "https://<domain>", "max_depth": 2, "max_breadth": 40, "limit": 60, "allow_external": true,
  "select_paths": ["/(brand|marke|press|presse|media|medien|newsroom|design|styleguide|downloads?|investor)[^/]*/?$", ".*\\.pdf$"],
  "exclude_paths": ["/20\\d\\d/", "/(shop|product|produkt|career|karriere|jobs)/"] }
```

---

## 2. Question strategy

### 2.1 Critique of the current logic [C]

| # | What the code does | Why it hurts |
|---|---|---|
| 1 | Questions arise only from conflicts (`decide()` → `conflict` / `question`). Uncontested tokens stay `derived`. | One source → no question → nothing confirmed, no rule, no exemplar. The product's best output (rules with examples) appears only when the input is messy. |
| 2 | Order = order of creation: colour families in declared order, then text colour, then fonts. `answer()` moves to `questions.find(open)`. | A secondary-grey question can come before the heading typeface. E2 in `ONBOARDING_RULES.md` asks for impact × uncertainty. |
| 3 | No cap. Each hue family, the text colour and both font roles can each raise a question. | With one or two files the thin-evidence rule fires for every family with a 10 % rival. Five questions × ~20 s is the whole demo. |
| 4 | Thin-evidence rule tests `nFiles < 3` — the **total** number of files. README and code comment say "fewer than 3 files back the leader". | With 3 files of which one mentions the colour, a 20 % rival is silently accepted. With 2 files that both agree, a 10 % stray still raises a question. |
| 5 | Leader is always option A; the share bar is shown on the tile. | Position and majority anchoring. E3 asks for random sides. |
| 6 | Binary A/B only; "both" → `flexible`, no rule, no check. | "Both" nearly always means "each has its job". The most useful rule (scope) is thrown away. The README lists this as a known limit. |
| 7 | Font options render with `font-family: "<name>", sans-serif` in the browser. | If the typeface is not installed on the demo laptop, **A and B look identical**. The question cannot be answered by eye. |
| 8 | Colour options are a hex chip plus sample text in that colour. | Two blues 6 ΔE apart are hard to judge as chips; in a rendered slide the difference (or its irrelevance) is obvious. |
| 9 | Spoken prompt is ~35 words (`spoken` in `colorQuestion`). | ≈ 14 s of speech before the user may answer [E at 150 words/min]. |
| 10 | Confidence after any answer is a fixed 0.8, voice or click. | A misheard "A"/"B" in a loud hall is recorded with the same weight as a click. |
| 11 | The document-plan dialogue (up to two spoken rounds) blocks the path to the first measured value. | ~40 s of a 3-minute demo on the least visual step [E]. |
| 12 | `UploadCard.take()` reads `list[0]` only. | Dropping five PDFs ingests one. |

### 2.2 As an active-learning problem [E]

Each token is a small categorical belief over candidates (the normalised shares already in `score_breakdown`). A question is worth asking when the *expected change to what gets rendered* is large.

```
priority(q) = impact(token) × uncertainty(q) × visibility(A,B) × answer_quality(channel)

impact        color.primary 1.0 · font.heading 0.9 · logo 0.9 · color.text 0.7 · font.body 0.7
              color.background 0.6 · accent 0.5 · secondary 0.4 · surface 0.2 · named extras 0.1
uncertainty   binary entropy of the two leading shares, in bits (0…1)
visibility    colours: min(1, ΔE00(A,B) / 20)      fonts: 1 if different family class or both renderable, else 0.5
answer_quality 1 − H2(ε):  click ε≈0.05 → 0.71   voice ε≈0.20 → 0.28
```

- The last line is the quantitative case for **click first, voice as an option** in a noisy hall: under these noise assumptions a click carries about 2.5 × the information of a spoken "A"/"B". The engine already uses 0.2 as answer noise (comment in `answer()` [C]). Remedy for voice: echo what was heard on the chosen tile for a second, with Undo — do not re-ask.
- Skip anything below 0.1 (E2's "0.1 bit" rule, now weighted).
- Better `impact` once the preview component exists: the share of preview pixels that change between A and B. It is deterministic and needs no table.

### 2.3 Batching: one card for everything that agrees

"**12 values your brand page states match what your website uses. Confirm all**" — a grid of swatches and type samples with their role names, pre-ticked, one button.

- Included: declared in an A ≥ 0.9 source **and** the most-used value, or measured in ≥ 2 independent sources without a rival ≥ 5 %.
- Excluded and marked amber: anything with an open question. The batch click must not swallow a conflict.
- Tap a swatch to un-tick it → it becomes a question or goes to the review list.
- Engine effect: status → `confirmed`, `confirmed_by`, one bump of `rule_set_version`, one rule per token of the form "Use {value} for {role}" with the declared sample as the good example. No bad example exists yet — say so in the rule instead of inventing one.
- This satisfies E8 (only a human click confirms) with one click instead of twelve.

### 2.4 Rendered previews instead of hex chips

- Same mini slide twice, one token swapped, sides shuffled, a small marker on the element that differs. Colour and font questions share the component from section 5.
- Typeface not available in the browser (`document.fonts.check()` is false): show **crops from the source pages** instead. Evidence rows carry `page` and `sample`; `Measurement.lines` carries a bounding box per text line [C], so the crop is the thumbnail region of the line that contains the sample. Label it "as seen in offer.pdf p. 2".
- Drop the share bar from the tile; keep the numbers in the reason line underneath.

### 2.5 Fast path "looks right"

After ingest, show the proof slide rendered from the current leaders:

- **No question above threshold** → button "Looks right — confirm all N". Done in one click.
- **Questions above threshold** → the affected elements pulse on the preview; the button reads "Looks right except the 2 marked", and the two questions sit next to the preview.
- "Something's off" → click the element (section 5).

### 2.6 Scope questions the A/B cannot express

Detect the split before asking. For two rival candidates, compare *where* each was seen: role (heading/body), size bucket, medium (`computed` vs `mupdf`), document type — all on the Evidence rows already [C]. If the supports barely overlap (Jaccard < 0.2 [E]), do not ask "A or B". Ask a yes/no hypothesis:

> "Tiempos appears only in headlines above 40 px on your website. Diatype sets everything else. Keep it that way?" — **Yes, that's the rule** · No, one of them is wrong

- Yes → two confirmed rules with scope (`role: heading, min_size: 40, medium: web` / `*`), each with the other as bad example in its scope. `Rule.scope` exists as `{doc_types, medium}` [C]; add `role` and `min_size`.
- No → fall back to the A/B.
- The same pattern covers print vs screen colours: a PDF blue 3–8 ΔE off the declared sRGB value in *every* PDF is a conversion shift, not a rival [E]. Do not ask; store it as the print variant.
- After a plain A/B, "both" should open the same chips ("A for: headlines · body · web · print · slides") pre-filled from evidence, instead of ending in `flexible`.

### 2.7 When to ask nothing

1. One candidate only.
2. Rival under 5 % from one source (today's accident rule).
3. Rival within 5 ΔE00 (today's merge); for body-text greys raise to 8 — the impact is too small to spend a question on [E].
4. Priority under 0.1.
5. Supports are disjoint and the split is the obvious one → scope hypothesis, not A/B.
6. Systematic medium shift (print vs screen).
7. The token is not used by any document type on the plan → park it.
8. Nothing was found at all (no logo, no secondary colour): that is a **gap**, not a question. Ask for a source, not for a value.

### 2.8 Question budget

| | 3-minute demo | 15-minute onboarding |
|---|---|---|
| Source list confirm | 1 click | 1 click + edits |
| Batch confirm | 1 click | 1 click + un-ticks |
| A/B or scope questions | **max 2**, priority ≥ 0.15, one colour + one typeface if available | **max 10** (E2), priority ≥ 0.1, stop when the preview no longer changes |
| Proof correction | 1 demonstrated | free |
| Spoken prompt | ≤ 12 words: "Two blues. Darker from your brand page, lighter on your site. Which?" | same |
| Everything else | "4 smaller points parked" — a count with a link | review list |

Selection: sort by priority, take from the top, at most one question per token, prefer variety of kind in the demo. Time per question ≈ 5 s prompt + 3 s answer + 2 s feedback → two questions fit in 25 s [E].

---

## 3. How others onboard a brand

All rows [S] unless marked. "Not confirmed" means the sub-agent could not find the feature documented, not that it does not exist.

| Product | Input | Time to first result | What the user confirms | Reported weaknesses | Source |
|---|---|---|---|---|---|
| **Canva** Brand Kit Builder | Website URL or guideline PDF (< 200 MB); paid plans, admins | URL "usually instant", PDF about a minute, ~3 clicks | Review and edit extracted logos, colours, fonts, voice | Results vary; sites may block it; scanned PDFs fail; may replace content in an incomplete kit; third-party posts report a stray photo colour and an outdated footer logo | https://www.canva.com/help/brand-kit-builder/ |
| **Adobe GenStudio** | Guideline PDF/DOC, URL, or manual | URL route under a minute, 6 steps | "Ready to review" prompt, field edits, draft → publish | Login-gated pages give little; retailer URLs deprioritised | https://experienceleague.adobe.com/en/docs/genstudio-for-performance-marketing/user-guide/guidelines/add-guidelines |
| **Adobe Express** | PDF or image extraction (beta, search snippet only), manual, CC Library | not stated | Review and save; role tags for colours and fonts | URL import not confirmed | https://www.adobe.com/express/learn/blog/brand-kits |
| **Figma Make kits** | Published library, npm package, Markdown guidelines | 6 steps incl. test prompt | Test by prompting, then publish | Tokens flattened to one CSS file; guidelines file starts empty; manual re-add after library change | https://help.figma.com/hc/en-us/articles/39241689698839-Get-started-with-Make-kits |
| **Gamma** import theme | PPTX or Google Slides only | not stated | One review screen: name, accent, backgrounds, heading/body font, logo; "Save and finish" or "Save and customize" | Auto-contrast changes entered hex codes unless switched off; users: colours come over, layouts do not | https://help.gamma.app/en/articles/11029150-how-do-i-customize-themes-colors-and-fonts-in-gamma |
| **Beautiful.ai** | Manual; PPT upload (snippet only) | not stated | Live preview, lockable kit | URL import not confirmed | https://www.beautiful.ai/brand-controls-themes |
| **Pitch** | The brand's domain (AI action) or manual builder | not stated | No review step described | Docs do not say what is read from the site | https://help.pitch.com/en/articles/4059534-create-your-own-slide-style |
| **Presentations.ai / Plus AI / Chronicle** | URL (Presentations.ai); manual role slots (Plus AI); manual upload (Chronicle) | not stated | — | Plus AI: no extraction, no preview, no SVG logo | https://www.presentations.ai/faq · https://guide.plusai.com/ai-for-presentations/custom-branding |
| **Frontify** | Manual palettes and fonts | — | — | AI import of an existing PDF guideline not confirmed | https://help.frontify.com/en/articles/11991875-essentials |
| **Brandfetch** (API) | Domain, URL, email, ticker | Indexed: immediate; else queued, retry in 1–2 min | Nothing (API) | Reflects the website, not a guideline; palette may have no `primary`; light-theme logo for only ~20 % of long-tail brands (self-reported) | https://docs.brandfetch.com/brand-api/overview |
| **Jasper** Brand Voice | Up to 8 samples: text, files, URLs | ~10 steps | Generated description, toggle source excerpts, with/without preview | URL crawl can fail; visual guidelines are free text | https://help.jasper.ai/hc/en-us/articles/18618693085339-Brand-Voice |
| **Writer** voice | Pasted text only (≥ 300 words) | ~8 steps | Editable traits, live test window | No file or URL input documented | https://support.writer.com/articles/2129182165-how-to-calibrate-voice-for-your-content |
| **Lovable** design systems | npm, public Git URL, files, PDFs, screenshots | 4 steps ending in "Release version" | Review generated schema, edit `system.md`, versioned release | React only; uploads "best-effort"; no private repos | https://docs.lovable.dev/features/design-systems |
| **v0** design systems | npm, GitHub, Storybook/docs links, Figma frames, screenshots + notes on anti-patterns | 6 steps | Builds a starter app and **pauses for review**; approve → saved `SKILL.md` | Max three reference sources; old chats do not update | https://v0.app/docs/design-systems-2 |
| **Bolt** design systems | ≤ 10 files, public URL, GitHub, Storybook URL, npm + instructions | **45–60 minutes**, email when ready; team plans | Generated Storybook; manual re-sync | Conflicting sources break consistency; docs-only source yields a theme, not components | https://support.bolt.new/building/design-system/add-design-system.md |
| **Google Stitch** + DESIGN.md | "Import from Website" URL, DESIGN.md, images | not stated | Chat fixes; generated rule book | Forum: locked tokens overridden by Material defaults; Do's and Don'ts ignored | https://github.com/google-labs-code/design.md |
| **Relume** | Colour picker and font choice only | "in minutes" | Shuffle/lock per attribute, share top 3 concepts | No URL, logo or PDF import | https://www.relume.ai/style-guide |
| **Framer** | Prompt, reference URLs, screenshots, DESIGN.md | not stated | Canvas edits | No verification step documented | https://framer.com/wireframer |
| **Webflow** AI site builder | One prompt with colours/fonts/vibe | 6 steps, "in minutes" | Theme picker with fine-tuning, auto style-guide page | Named hex and fonts are mapped to the theme system, not copied | https://help.webflow.com/hc/en-us/articles/38840145286035 |

### Patterns worth copying

1. **One URL in, an editable draft out in under a minute** (Canva, GenStudio). This is the bar for the demo.
2. **One intake pane for URL + files + a free-text "prefer / ignore" note** (Bolt, v0).
3. **A compact review screen of about six fields with two exits** — finish now, or open the full editor (Gamma).
4. **A proof artefact before saving** (v0 starter app, Bolt Storybook, Jasper with/without preview, Figma Make test prompt).
5. **Draft → publish gate with versions** (GenStudio, Lovable, v0). `rule_set_version` already exists; show it as a release.
6. **Role slots, not loose swatches** (Plus AI, Adobe tags, Brandfetch roles).
7. **Toggle the source excerpts that feed the result** (Jasper) → our source checklist with un-tick.
8. **Re-entry banner while the kit is incomplete** (Canva) → our known-gaps card.
9. **Contrast guardrail with a visible opt-out** (Gamma) — warn, never silently change a value.
10. **Say honestly what was mapped rather than copied** (Webflow).

### Gaps we can beat

| Gap in the field | Our answer |
|---|---|
| No end-user tool shows where a value came from. Brandfetch's API (usage counts, contrast pairs) is the nearest. | Evidence wall per token; `provenance.json` next to the export. |
| One source per run; no reconciling of URL vs PDF vs deck. Bolt documents that conflicts degrade output. Canva may silently replace content. | Disagreement is the product: scored, explained, asked. |
| No per-field confidence — "results vary". | Status ladder measured → declared → corroborated → confirmed, with the reason. |
| The website is treated as the brand. | Authority weights; a stated guideline outranks usage; usage that contradicts it raises a question. |
| Rules arrive as prose; Do's and Don'ts are reportedly ignored by the generator (Stitch forum). | One rule per answer with a machine check and a good/bad pair. |
| Cloud only; Bolt needs 45–60 minutes. | Local models, code measures; minutes, on the laptop. |
| Tokens import, layouts do not (Gamma's top complaint). | Not solved by us either. Do not claim it. |

---

## 4. Trust and transparency UX [E]

**Per token — one line of provenance, always visible.** Replace "*n* evidence rows" in `ResultCard` with three chips:

`declared · brand.example.com/colors` &nbsp; `measured · 4 of 5 sources` &nbsp; `61 % of weighted use`

**Status ladder in words, not a percentage.** `token.confidence` is a share of evidence until an answer hard-sets it to 0.8 [C]; a bare "80 %" claims more than it knows.

| Shown as | Rule |
|---|---|
| **confirmed** | a human click |
| **corroborated** | declared in a guideline and most-used in ≥ 2 sources |
| **declared** | stated in writing, usage thin or absent |
| **measured** | seen in use, never stated |
| **thin** | one source only |
| **contested** | open question |

**Evidence wall per colour (click a swatch).** A drawer with: the swatch large; the sentence that declares it, quoted from the source; a grid of page thumbnails where it appears, each captioned "p. 2 · heading 30 pt · 'Angebot'"; near variants merged into it with their ΔE; rivals with their own thumbnails; the score bar split into A × P × role. Every field already exists on `Evidence` and `Token.score_breakdown`, and thumbnails are served by `/api/file` [C]. Bounding-box highlights on the thumbnails are a later step (lines have boxes; colour fills do not yet).

**Known gaps that name the next upload.** Three kinds:

| Gap | Text shown | Source that fills it |
|---|---|---|
| Value not found (`field_status = not_found`, exists [C]) | "No logo file found." | press kit, brand guide |
| | "Heading sizes for slides are a guess — no deck seen." | any deck as PDF |
| | "No print colours (CMYK/Pantone)." | guideline PDF |
| Gated source detected | "A brand portal exists behind a login." | export PDF, drop it in |
| Planned document type without example (exists as `missing` [C]) | "No invoice seen yet." | one real invoice |

The generation engine replaces every `null` with its own default, e.g. `#3B82F6` for a missing secondary [C, README]. Show gaps in the proof as a hatched "not found" patch, never as a default colour that looks like a decision.

**Completeness as readiness per document type, not one percentage.**

`Ready for: slides ✔ · letter ✔ · offer ◐ (no example) · invoice ✖`

computed from which fields each document type needs and their `field_status`. Underneath, one thin bar in three segments: confirmed · found · missing. A single "72 %" invites chasing 100 %; "ready for slides" tells the user they can stop.

**Who did what.** A three-item legend on the result: *code measured · a local model labelled the page type · you confirmed*. Keep the model inspector, collapsed by default during the demo.

---

## 5. Proof at the end: an on-brand sample with click-to-correct [E]

**Build once, use three times** (A/B previews, fast path, final proof).

- New `src/components/proof.tsx`. A pure function `themeFromTokens(session.tokens)` → `BrandTheme { primary, secondary, accent, background, surface, text, textSecondary, headingFont, bodyFont, h1, body, logo?, name, tagline }`, computed in the browser. No API call, no model.
- Three small templates as plain React + CSS variables in a fixed-size box scaled with `transform: scale()`:
  - **Slide** 16:9 — title, two bullets, accent bar, button-like chip, logo corner.
  - **Letterhead** A4 top third — logo, sender line, subject in heading font, two lines of body.
  - **Social card** 1:1 — primary background, tagline or website headline (already extracted [C]).
- Every element carries `data-token="color.primary"` (some carry two: the title has `font.heading` and `color.text`).
- **"That's wrong" mode**: click an element → popover with one row per token on it. Each row lists the other candidates from `token.score_breakdown` as swatches or type samples, plus "enter a value" and "this is fine". Choosing one calls the engine.
- Engine: extract the body of `answer()` into `confirmToken(session, path, chosen, rejected, via)` and add `correct()`. The correction writes the same thing an A/B answer writes: confirmed token, rule, good example (chosen), bad example (what the proof showed). Route: extend `/api/answer` with `{ tokenPath, value }`.
- **Overrides for A/B**: `<Slide theme={{ ...theme, primary: optionB }} mark="color.primary" />`.
- **Fonts**: `document.fonts.check('16px "ABC Diatype"')`. If false and the family is on Google Fonts, load it; otherwise render with a fallback and say so under the preview: "Stand-in typeface — ABC Diatype is not installed here." Do not hot-link the brand's own font files.
- **Logo**: the header SVG or favicon found in discovery, served from `.data/` through `/api/file`; without one, the company name set in the heading font.
- **Contrast**: compute WCAG contrast for text on background; under 4.5:1 show a warning chip. Never alter the value.
- **Optional**: "Download as PDF" through the headless Chrome already in the app (`Page.printToPDF`). No new dependency.

Effort: slide + letterhead + mapping 3–4 h; `correct()` and route 1 h; PDF export 1.5 h.

---

## 6. Recommended revised flow

### 6.1 Three-minute demo (target 2:45)

| Time | Step | Human input | Notes |
|---|---|---|---|
| 0:00–0:15 | One field: "Company name or website". Say it or type it. | 1 utterance | Sector classification runs in the background and shows up as a chip; it no longer gates anything. |
| 0:15–0:45 | **Discovery.** Sources appear one by one as chips with a badge: "brand page · states 14 values", "homepage", "press kit ZIP 12 MB · skipped", "portal behind login". | — | Guide speaks one sentence while it runs. Chrome pages measured in parallel. Cache results by URL so a rehearsed brand is instant. |
| 0:45–1:00 | **Source card**: "I found 6 sources. Use these?" Drop one prepared PDF to plant a disagreement. | 1 click (+1 drop) | This is the consent step and the authority check in one. |
| 1:00–1:20 | **Draft + live slide.** Palette and typefaces with provenance chips. Batch card: "12 stated values match your website. Confirm all." | 1 click | First rules appear. |
| 1:20–2:05 | **Two questions**, each two rendered slides side by side. One colour A/B; one scope yes/no ("Tiempos only for headlines?"). | 2 answers — one by voice for show, one by click | Heard answer echoes on the tile with Undo. "4 smaller points parked." |
| 2:05–2:30 | **Proof**: slide + letterhead. Click a wrong element, pick the right candidate, preview re-renders, rule with good/bad example appears. | 1 correction | The moment to show the evidence wall for one colour. |
| 2:30–2:45 | **Export**: `master_brand.json`, readiness line, known gaps with the next upload. Document plan shown here as "what to add next". | 1 click | Shown as a release: a new rule-set version. |

Total human input: **6 decisions** (name, source list, batch confirm, two questions, one correction) plus the download click. Only 2 are real questions.

Demo safety: click is the primary answer channel, voice the flourish; every spoken prompt ≤ 12 words; a pre-cached brand plus the built-in specimen as fallback when the hall Wi-Fi drops.

### 6.2 Fifteen-minute real onboarding

| Minutes | Step |
|---|---|
| 0–1 | Name or URL. |
| 1–3 | Discovery; source checklist; gated portal → "export PDF" instruction; free-text "ignore / prefer" note. |
| 3–6 | Drop real documents, several at once, guided by the document plan ("you have no invoice yet"). |
| 6–7 | Batch confirm; un-tick what looks wrong. |
| 7–12 | Up to 10 questions by priority, scope hypotheses first where supports are disjoint. |
| 12–14 | Proof for the top three document types on the plan; click-to-correct. |
| 14–15 | Known gaps, release as rule set v*n*, export. Offer a re-check when a source changes (Bolt/Lovable re-sync pattern). |

### 6.3 Ranked changes

Impact 1–5 for the demo and for real use; effort in hours for one developer who knows the code [E].

| # | Change | h | Impact | Files |
|---|---|---|---|---|
| 1 | **Preview component** (slide first), used in A/B tiles and as final proof | 3–4 | 5 | new `src/components/proof.tsx`; `src/components/cards.tsx` (`OptionTile`, `ResultCard`); `src/app/globals.css` |
| 2 | **Discovery "lite"**: extend the Chrome page script to return anchors and `<head>` metadata; sub-domain HEADs with soft-404 control; sitemap grep; source checklist card; feed the list into the existing multi-source loop | 2.5–3 | 5 | new `src/lib/discover.ts`; `src/lib/webpage.ts` (`COLLECT_SCRIPT`, `Collected`); `src/lib/engine.ts` (generalise `ingestExample` into `ingestMany`, new `discover`); `src/lib/types.ts` (`DiscoveredSource`, step `sources`); new `src/app/api/discover/route.ts`; `cards.tsx` (`SourcesCard`); `src/app/page.tsx` |
| 3 | **Batch confirm / "looks right"** | 1.5 | 5 | `engine.ts` (`confirmAll`, shared `confirmToken`); `src/app/api/answer/route.ts`; `cards.tsx` |
| 4 | **Question priority, cap, parked list, 12-word prompts** | 1.5 | 4 | `src/lib/analyze.ts` (priority on `Question`, sort, cap); `engine.ts` (`afterIngest`, `answer`, `wrapUp`); `types.ts` (`priority`, status `parked`) |
| 5 | **Click-to-correct** on the proof → token → rule | 1.5 (after 1) | 4 | `proof.tsx`; `engine.ts` (`correct`); `api/answer/route.ts` |
| 6 | **Small correctness fixes**: thin-evidence rule should count sources backing the leader, not all files; shuffle A/B sides; detect non-renderable fonts and show source crops | 1–2 | 3 | `analyze.ts` (`decide`); `cards.tsx` (`OptionTile`); `src/app/api/file/route.ts` if crops are cut server-side |
| 7 | **Plan step no longer blocks**: after the company answer go straight to discovery; show the plan at the end as "what to add next" | 1 | 3 | `engine.ts` (`setCompany`, `planPitch`, `wrapUp`); `page.tsx`; `cards.tsx` (`PlanCard` position) |
| 8 | **Scope hypothesis** (disjoint supports → yes/no → two scoped rules) | 3 | 3 demo / 5 real | `analyze.ts`; `types.ts` (`Question.kind: "scope"`, `Rule.scope.role`, `min_size`); `engine.ts`; `cards.tsx`; `src/lib/master-brand.ts` |
| 9 | **Evidence wall drawer** + provenance chips + status ladder in words | 2 | 3 | `cards.tsx` (`ResultCard`); new `src/components/evidence-wall.tsx` |
| 10 | **Readiness per document type + known gaps with next upload** | 1.5 | 3 | `src/lib/master-brand.ts` (`field_status` exists); `src/lib/profile.ts` (`gaps`); `cards.tsx` |
| 11 | **Tavily source search + map** behind the lite discovery | 1.5 | 2 demo / 4 real | `src/lib/tavily.ts` (`searchBrandSources`, `mapSite`); `discover.ts` |
| 12 | **Rule-based labelling of web sources** (path + count of stated hex codes) before the vision model; framework-default colour blocklist; new authority classes | 1.5 | 2 | `engine.ts` (`register`, `labelPage`); `analyze.ts` (`AUTHORITY`); `webpage.ts` |
| 13 | **Multi-file drop**; voice echo with Undo | 1 | 2 | `cards.tsx` (`UploadCard.take`); `page.tsx`; `src/components/guide.tsx`; `engine.ts` |

**If only five hours are left today:** #3 (1.5) + #4 (1.5) + the slide-only half of #1 (2). That alone turns "two A/B chips" into "confirm, two rendered questions, proof". Add #2 next: it is the "wow" at the start and reuses a loop that already works.

---

## 7. What was not checked

- No Tavily call was made; the two request bodies in 1.6 are built from the reference pages only.
- No timing of the current flow (Spark models were not called). All durations are estimates.
- Hit-rate percentages are estimates; the test is five companies, one run each, from one network.
- The competitor table rests on two sub-agents' reading of the cited pages; several vendor help pages blocked fetching (Adobe HelpX, Beautiful.ai support) and those cells rest on search snippets.
- Search summaries mentioning an internal ebm-papst brand portal and Telekom's "OneExperience" design system were not opened.

## Sources

Tavily: https://docs.tavily.com/documentation/api-reference/endpoint/search · https://docs.tavily.com/documentation/api-reference/endpoint/map · https://docs.tavily.com/documentation/api-reference/endpoint/crawl · https://docs.tavily.com/documentation/api-credits · https://docs.tavily.com/documentation/best-practices/best-practices-crawl · https://docs.tavily.com/documentation/search-crawler

Test sites (probed 28 Nov 2026): https://linear.app/brand · https://www.ebmpapst.com/de/de/newsroom.html · https://www.telekom.com/de/newsroom/mediencenter/medienmappen · https://www.telekom.design/ · https://github.com/telekom/scale · https://newsroom.dm.de/ · https://assets.dm.de/design-system/16.7.0/theme.min.css · https://styleguide.bundesregierung.de/ (→ `styleguide.bundesregierung.gov.de/sg-de`, pages `/basiselemente/farben`, `/downloads`) · Wikidata entities Q1279929, Q266572, Q9396

Competitors: URLs in the table in section 3, plus https://docs.brandfetch.com/brand-api/color-palette.md · https://docs.brandfetch.com/accuracy/coverage-and-quality.md · https://support.bolt.new/building/design-system/best-practices · https://v0.app/docs/design-systems-legacy · https://discuss.ai.google.dev/t/critical-inconsistency-issues-and-design-system-policy-overrides/143982 · https://ideas.gamma.app/ideas/p/branded-pptx-template-use-not-just-color-match · https://www.jasper.ai/visual-guidelines · https://github.com/anthropics/skills/blob/main/skills/brand-guidelines/SKILL.md · https://support.claude.com/en/articles/14604397-set-up-your-design-system-in-claude-design

Design intent in this workspace: `ONBOARDING_RULES.md` Part E and F · `notion-parts/2-getting-the-brand-in.md` · `DATA_FLOW.md` · `onboarding/README.md`
