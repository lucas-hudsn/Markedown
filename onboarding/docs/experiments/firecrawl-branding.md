# Experiment: Firecrawl's brand scan as one more source

Status: experiment, behind `FEATURE_BRAND_IMPORT`. On the `onboarding` branch, inside `onboarding/` only.
Checked against the real Firecrawl API once (28 Nov 2026, `https://firecrawl.dev`, 6.8 s, 1 credit); that answer is
kept as `fixtures/branding/firecrawl.dev.json`.

## What it does

The onboarding has no extra step. In the company step the guide already reads the company's own website with a
headless browser. With the flag on, Firecrawl reads the same site at the same time
(`formats: ["branding", "screenshot", "markdown"]`), and its reading is listed under "Your files and pages" as one
more source: `firecrawl.dev (Firecrawl brand scan)`. From there it is a source like any other. It gives evidence,
it takes part in the "which one is right?" questions, and it reaches the brand file through the same analysis.

How the scan is weighed (`src/lib/brandImport/source.ts`):

- It is turned into the same `Measurement` a web page read by our own browser gives, labelled "Website"
  (authority 0.5, as for any page of the site). Pages of one website count as one independent source
  (`origin()` in `analyze.ts`), so the scan does not make the website count twice against a PDF.
- The roles Firecrawl names (primary, secondary, accent) are **hints**, like a variable name in a stylesheet: they
  say which colour plays which role and add no weight (`extractor: "scan"`). A role a brand guide states in
  writing still wins.
- Firecrawl says which values a page uses, not how much of the page they cover. So the background counts as the
  page, each brand colour as one button (160 by 44 px), and text by the amount of text in the page's own words at
  the sizes Firecrawl read, never more than a quarter of the page. Sources that were really measured outweigh it.
- Nothing from a scan counts as stated in writing, and nothing is confirmed: only the owner confirms.
- Firecrawl's view of the voice (tone, energy, audience) is a model's guess. It is shown in the note under the
  source and goes nowhere else; `session.voice` stays what a brand guide says in its own words.

If the scan fails, is too slow (45 s), or the flag is off, the company step goes on exactly as before.

| Part | Where |
| --- | --- |
| The scan as a source (`brandScanSource`, `scanToMeasurement`) | `src/lib/brandImport/source.ts` |
| Firecrawl call, timeout, retry, typed errors, mock mode | `src/lib/brandImport/firecrawlClient.ts` |
| URL normalising and SSRF guard | `src/lib/brandImport/url.ts` |
| CSS colour → `#RRGGBB` | `src/lib/brandImport/colors.ts` |
| Firecrawl's answer in our own terms (`normalizeBranding`) | `src/lib/brandImport/normalize.ts` |
| 7-day cache per domain, screenshot kept next to it | `src/lib/brandImport/store.ts` |
| Fixtures | `fixtures/branding/firecrawl.dev.json` (a real answer); `complete`, `sparse`, `dark` (hand-written, tests only) |
| Tests | `tests/brand-import/*.test.ts`, `tests/setup.mjs` |

Edits to existing files, each marked "experiment (FEATURE_BRAND_IMPORT)": `src/lib/engine.ts` (`setCompany`
registers the scan), `src/lib/analyze.ts` (named roles become hints), `src/lib/measure.ts` (`CssFacts.named`),
`src/lib/types.ts` (`Evidence.extractor` gains `"scan"`, `SourceFile.read_by`, `Health.brand_import`),
`src/app/api/health/route.ts`, `src/app/page.tsx` (one status chip), `src/components/cards.tsx` (the line under
the source's name), `.env.example`, `package.json`.

`master_brand.json` keeps its shape: the scan is a source of kind `web` like the other pages.

## How to run it

```bash
cd onboarding
npm test          # 58 tests, no network, no key
npm run dev       # http://localhost:3100
```

Then start an onboarding and give a company with a website. The scan shows up in "Your files and pages".

Environment (`onboarding/.env.local`, never committed):

| Variable | Meaning |
| --- | --- |
| `FEATURE_BRAND_IMPORT=true` | the scan is on. Anything else: off. |
| `FIRECRAWL_MOCK=false` | scan real websites. Needs the key. About 1 credit per site, kept for 7 days. |
| `FIRECRAWL_MOCK=true` | no calls. Only an answer recorded for exactly that domain is used. Default when unset, except with `NODE_ENV=production`. |
| `FIRECRAWL_API_KEY=fc-…` | server side only. Without it, real mode skips the scan. |

`READ_COMPANY_WEB=0` switches the scan off together with the guide's own reading of the site. The dev server
picks up changes to `.env.local` without a restart.

Mock mode never uses the made-up sample brands as a source: they are another company's colours and would end up
in this company's brand file. To get a recorded answer for a site (one credit, through the app's own client):

```bash
npm run brand:record                        # https://firecrawl.dev
npm run brand:record -- https://telli.com   # another site
npm run brand:record -- telli.com --fresh   # read again although a copy from the last 7 days is stored
```

The script prints what the answer became in our terms and fills the 7-day cache, so the next onboarding for that
site costs nothing. The fixture it writes is trimmed for the repository: `data.branding` is untouched, the
screenshot link loses its signature, `metadata` keeps only the keys this feature reads, and `markdown` is cut to
its first lines.

## Data

No database, so no migration. Under `.data/` (gitignored):

- `brand-import/cache/<domain>.json`: the raw answer for a domain, reused for 7 days. Only real answers are cached.
- `brand-import/cache/<domain>.png`: the screenshot of that answer. Firecrawl's link to it expires after a day.

In a session the scan is an ordinary source: an entry in `session.files` (`kind: "web"`, `read_by: "firecrawl"`,
`found_by_guide: true`), its measurement in `.data/uploads/<sessionId>/<fileId>.measure.json`, its thumbnail next
to it.

## Behaviour worth knowing

- Errors inside the client: `INVALID_URL`, `SITE_BLOCKED`, `TIMEOUT`, `NO_CREDITS` (402), `RATE_LIMITED` (429),
  `UNKNOWN`, plus `NOT_CONFIGURED` (no key, or 401). As a source none of them stops the onboarding: the server
  logs the code (never the key or the response) and the company step goes on without the scan.
- One attempt may take 45 s inside the client, with one retry after a timeout, a dropped connection, a 5xx answer
  or Firecrawl's 408. The company step itself waits 45 s for the scan and then goes on.
- Colours: hex (3, 4, 6, 8 digits), `rgb()`, `rgba()`, `hsl()`, `hsla()` and the CSS colour names become uppercase
  six-digit hex. A half-transparent colour is laid over the page background. Anything else is dropped.
- A typeface is only weighed with the text it is set in. Without a text colour in the answer the scan gives
  colours only.
- The screenshot link comes from an outside answer: it is fetched only if it is a public https address and the
  bytes are a PNG of at most 8 MB. Without it the source has no thumbnail and is otherwise complete.
- Running the company step again does not list the scan twice (same hash) and costs nothing (cache).

## Differences between the task text and the live reference / SDK types

Checked on 28 Nov 2026 against `docs.firecrawl.dev/api-reference/endpoint/scrape`, `docs.firecrawl.dev/features/scrape`
and the SDK's `BrandingProfile` (`apps/js-sdk/firecrawl/src/v2/types.ts`). Where they differ, the code follows the SDK.

| Task text | What the reference and the SDK say | Handling |
| --- | --- | --- |
| `fonts`: array of font families | array of objects `{ family: string, … }` | objects and plain strings are both read |
| not listed | top-level `brandName` | kept as `meta.brandName` |
| not listed | top-level `tone: { voice, emojiUsage }`, next to `personality` | `tone.voice` stands in when `personality.tone` is missing |
| `typography`: families, sizes, weights, line heights | also `fontStacks` (arrays per role); `fontSizes` has `small`; sizes are strings with a unit (`"48px"`); `lineHeights` are numbers | stacks are a fallback for the families; sizes are parsed to px |
| `spacing.borderRadius` | a string (`"8px"`); `baseUnit` is a number; also `gridGutter`; `padding` / `margins` are maps of numbers | parsed to px |
| `components.input` | `borderColor`, `focusBorderColor`, `borderRadius`; no background | no surface colour comes from it unless a site adds one |
| `personality {tone, energy, targetAudience}` | `tone` is one of professional, playful, modern, traditional, minimalist, bold; `energy` is low, medium, high | stored as text, editable |
| `logo`: string URL | `string or null`; `images.*` may be null too | null-safe |
| a confidence per section | none in the docs or the SDK type; real answers carry `confidence: { buttons, colors, overall }` | Firecrawl's overall score is shown in the note under the source; it does not weigh anything |
| our schema asks for `surface` | Firecrawl names no surface colour | left out unless a response carries one as an extra key |
| timeout "e.g. 45s" | request field `timeout` is in milliseconds (default 60 000, maximum 300 000) | we send 40 000 and hang up at 45 000 |
| not mentioned | Firecrawl keeps its own cache (`maxAge`, default 2 days) | left at the default; "Re-import" sends `maxAge: 0` |
| `screenshot` | a URL on Firecrawl's storage that expires after 24 hours | fetched once and kept next to the cached answer, as the source's thumbnail |
| 402 / 429 | 402 body carries `code: "insufficient_credits"`; the 429 body has only `error`; 408 carries `SCRAPE_TIMEOUT`; 500 `UNKNOWN_ERROR` | mapped by status first, then by code and text |
| not mentioned | two layers: HTTP 200 means the API call worked, `data.metadata.statusCode` is the page's own status | a page status of 401/403/451 → `SITE_BLOCKED`, 404/410 → `INVALID_URL` |

### What the real answer showed (firecrawl.dev, 28 Nov 2026)

Things that are in neither the docs pages nor the SDK type:

| In the real answer | Handling |
| --- | --- |
| each entry of `fonts` has a `role` (`"body"`, `"monospace"`); the mono font appeared only there | fonts are placed by role when `typography` does not name them (this was a bug the real run found: the mono font was missed) |
| `confidence: { buttons: 1, colors: 0.88, overall: 0.94 }` | shown in the note under the source; not used as a weight |
| `designSystem: { framework: "tailwind", componentLibrary: "" }` | not used; stays in the raw payload |
| `components.*` also carry `borderRadiusCorners` and `shadow`; `input` has `background` and `textColor`; `borderColor` can be `null` | only background, text colour and radius are read; `"transparent"` is no colour |
| `images.logoHref` | not used |
| the logo is an inline `data:image/svg+xml;utf8,…` picture (4 400 characters), not a link | accepted up to 200 000 characters |
| the screenshot is a signed Google Cloud Storage link (`GoogleAccessId`, `Expires`, `Signature`) | fetched once for the thumbnail (public https PNG only); the signature is dropped from the committed fixture |
| `metadata` carries the page's own meta tags (`og:*`, `twitter:*`, tracing headers) next to Firecrawl's fields (`scrapeId`, `proxyUsed`, `creditsUsed`) | only favicon, og image and site name are read |

Confirmed by it: colours come as uppercase `#RRGGBB`; sizes as `"52px"`; `baseUnit` as a number and `borderRadius`
as `"6px"`; `personality` as documented; `timeout: 40000` in the request is accepted; `creditsUsed` is 1 for the
three formats together. This answer had no `fontWeights`, no `lineHeights`, no `textSecondary` and no `tone`, so
"treat everything as optional" holds.

Still not confirmed: the real bodies of 402 and 429 answers, how a blocked site looks, whether a failed or retried
scrape is billed, and how other sites differ (one site was read).

## Credits per onboarding

A scrape costs 1 credit; the recorded answer confirms `creditsUsed: 1` for branding, screenshot and markdown
together.

- First onboarding for a domain: 1 credit.
- The same domain again within 7 days, in any session: 0 (our cache).
- Mock mode: 0.

## Dependencies

None added. The `firecrawl` SDK was left out on purpose: the app has four dependencies and already calls Tavily and
Ollama with `fetch`; the SDK would bring axios and zod for a single POST. Tests use Node's own runner.

## Known gaps

- One site has been read for real (firecrawl.dev). The error paths (402, 429, blocked sites, timeouts) are tested
  against the documented answers only.
- Only the company's website is scanned, once, in the company step. A page the owner adds under "Your files and
  pages" is read by our own browser and not by Firecrawl.
- The logo Firecrawl finds is not offered as a logo candidate. The logo still comes from our own reading of the
  site and of the files.
- The areas given to a scan's values are conventions (see above), not measurements.
- If Firecrawl and our own reader disagree on a role, the analysis treats both as hints and decides by weight;
  there is no rule yet for which reader to trust more.
- `oklch()`, `lab()`, `color()` and CSS variables are dropped as "not a colour we can read".
- The SSRF guard looks at the address only. It does not resolve DNS, so a public name that points at a private
  address passes. The scan itself is done by Firecrawl's servers, not by this machine.
- The app has no linter; "lint" here means `tsc --noEmit`. None was added.

## Open decisions

1. Should the scan also run for pages the owner adds by hand (one credit each)?
2. Mock default: recorded answers only unless `FIRECRAWL_MOCK=false`. Safe for credits, but a key alone does not
   switch the scan on for new sites. Flip the default once the key is in everyday use?
3. Should Firecrawl's logo and its reading of the voice feed the logo choice and `session.voice`, marked as a
   model's guess?

## History

The first version (commits `20a4b26` to `9f2b633`) was a separate step 0: a card that asked for the website,
showed an editable draft, and saved its own brand profile (`/api/brand-import/*`, `/api/brand/<id>/tokens`).
After trying it, the owner asked for no extra step and the scan as a source instead. The card, its routes, the
profile store and the token export were removed; they are in the git history if wanted again. The original plan
for that version is in the same history (`docs/experiments/firecrawl-branding.md` at `9f2b633`).
