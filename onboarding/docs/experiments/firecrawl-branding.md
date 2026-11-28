# Experiment: brand import from a website (Firecrawl `branding`)

Status: experiment, behind `FEATURE_BRAND_IMPORT`. Built on the `onboarding` branch, inside `onboarding/` only.
Run once against the real Firecrawl API on 28 Nov 2026: `https://firecrawl.dev`, through the app's own client,
6.8 s, 1 credit. That answer is kept as `fixtures/branding/firecrawl.dev.json`. Everything else was checked in mock
mode and against the live documentation.

## What was built

A step 0 in front of the onboarding: the owner types a website address, the server asks Firecrawl for the page's
brand (`formats: ["branding", "screenshot", "markdown"]`), turns the answer into our own tokens, and shows them as an
editable draft. "Looks right, save" stores a brand profile (`version: 1`, `source: "firecrawl_import"`).
"Skip and set up manually" goes on with the onboarding as it was.

| Part | Where |
| --- | --- |
| URL normalising and SSRF guard | `src/lib/brandImport/url.ts` |
| Firecrawl call, timeout, retry, typed errors, mock mode | `src/lib/brandImport/firecrawlClient.ts` |
| CSS colour → `#RRGGBB` | `src/lib/brandImport/colors.ts` |
| `normalizeBranding`, contrast warnings, checking of edited drafts | `src/lib/brandImport/normalize.ts` |
| Cache, per-session state, profiles (JSON files) | `src/lib/brandImport/store.ts` |
| Import, save, skip | `src/lib/brandImport/service.ts` |
| W3C design tokens and CSS variables | `src/lib/brandImport/tokens.ts` |
| API | `src/app/api/brand-import/**`, `src/app/api/brand/[id]/tokens` |
| The card | `src/components/brand-import.tsx`, styles at the end of `src/app/globals.css` |
| Fixtures | `fixtures/branding/{complete,sparse,dark}.json` (hand-written), `firecrawl.dev.json` (a real answer) |
| Tests | `tests/brand-import/*.test.ts`, `tests/setup.mjs` |

Edits to existing files are small and marked with "experiment (FEATURE_BRAND_IMPORT)": `src/app/page.tsx` (renders the
card, holds the company card back until the step is settled), `src/lib/types.ts` and `src/app/api/health/route.ts`
(one `brand_import` field in the health answer, so the page knows the flag and the mode), `src/lib/engine.ts` (the
guide's opening line), `.env.example`, `package.json` (`test` and `brand:record` scripts).

With the flag off the page never renders the card, the guide says its old opening line, and every route of the
feature answers 404. The `Session` type and `master_brand.json` are untouched.

## How to run it

```bash
cd onboarding
npm test          # 59 tests, no network, no key
npm run dev       # http://localhost:3100
```

Environment (`onboarding/.env.local`, never committed):

| Variable | Meaning |
| --- | --- |
| `FEATURE_BRAND_IMPORT=true` | switches the step on. Anything else: off. |
| `FIRECRAWL_MOCK=true` | answer from `fixtures/branding/`. Default when unset: on, except with `NODE_ENV=production`. |
| `FIRECRAWL_MOCK=false` | call the real API. Needs the key. |
| `FIRECRAWL_API_KEY=fc-…` | server side only. Without it, real mode answers "no working Firecrawl key". |

Restart the dev server after changing them.

Mock mode: any address gives the complete sample. A host with `dark` in its name gives the dark sample, one with
`sparse` the sparse one. These hosts play an error, so each message can be seen: `blocked.example`,
`timeout.example`, `no-credits.example`, `rate-limited.example`, `unknown.example`. A fixture named after a domain
(`fixtures/branding/firecrawl.dev.json`) wins for that domain.

Real mode: set the key and `FIRECRAWL_MOCK=false`. To read one site through the app's own client and keep the
answer as a fixture (one credit; the flag and the mock setting do not matter for this):

```bash
npm run brand:record                        # https://firecrawl.dev
npm run brand:record -- https://telli.com   # another site
npm run brand:record -- telli.com --fresh   # read again although a copy from the last 7 days is stored
```

The script prints what the answer became in our tokens. It also fills the 7-day cache, so importing the same site
in the app afterwards costs nothing. The fixture it writes is trimmed for the repository: `data.branding` is
untouched, the screenshot link loses its signature, `metadata` keeps only the keys this feature reads, and
`markdown` is cut to its first lines.

Export for agents, once a profile is saved (the links are on the card):
`GET /api/brand/<id>/tokens` (W3C design tokens) and `GET /api/brand/<id>/tokens?format=css` (CSS variables).

## Data

No database, so no migration. Three kinds of JSON file under `.data/` (gitignored):

- `brand-import/cache/<domain>.json`: the raw answer for a domain, reused for 7 days. Only real answers are cached;
  fixtures never are, so sample data cannot stand in for a real read later.
- `brand-import/sessions/<sessionId>.json`: where a session stands (`draft`, `saved`, `skipped`), the draft as
  imported, and the raw payload.
- `brand-profiles/<id>.json`: `brand` holds the final values (the owner's edits included); `import.draft` and
  `import.raw` hold the import exactly as it came. Saving again writes the next version of the same profile.

An uploaded logo goes to `.data/uploads/<sessionId>/brand-logo.<ext>`.

## Behaviour worth knowing

- Errors: `INVALID_URL`, `SITE_BLOCKED`, `TIMEOUT`, `NO_CREDITS` (402), `RATE_LIMITED` (429), `UNKNOWN`, plus
  `NOT_CONFIGURED` (no key, or 401), which the task did not list. Each has one sentence for the user in
  `ERROR_MESSAGES` (`types.ts`).
- One attempt may take 45 s. One retry after our own timeout, a dropped connection, a 5xx answer or Firecrawl's
  408. No retry after any other 4xx. A page that answers 401/403/451 to the scraper counts as blocked.
- Colours: hex (3, 4, 6, 8 digits), `rgb()`, `rgba()`, `hsl()`, `hsla()` and the CSS colour names become uppercase
  six-digit hex. A half-transparent colour is laid over the page background. Anything else is dropped.
- Fallbacks: logo → `images.logo` → favicon → og image (the card says when it shows a stand-in). No heading font →
  the body font, and the card says so.
- Contrast: text on background, and button text on the primary colour, against 4.5:1. Pairs below it are flagged
  on the card. Nothing is changed for the owner.
- `meta.confidence` is our own count: the share of a section's fields that were detected. Firecrawl's own scores
  (`confidence.overall`, `.colors`, `.buttons` in real answers) are kept next to it as `meta.providerConfidence`,
  and the card shows the overall one.
- "Re-import" skips our cache and asks Firecrawl for a fresh read (`maxAge: 0`).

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
| a confidence per section | none in the docs or the SDK type; real answers carry `confidence: { buttons, colors, overall }` | both are kept: our coverage per section, and Firecrawl's scores as `meta.providerConfidence` |
| our schema asks for `surface` | Firecrawl names no surface colour | `null` ("not detected") unless a response carries one as an extra key |
| timeout "e.g. 45s" | request field `timeout` is in milliseconds (default 60 000, maximum 300 000) | we send 40 000 and hang up at 45 000 |
| not mentioned | Firecrawl keeps its own cache (`maxAge`, default 2 days) | left at the default; "Re-import" sends `maxAge: 0` |
| `screenshot` | a URL on Firecrawl's storage that expires after 24 hours | the card says so when it can no longer load it |
| 402 / 429 | 402 body carries `code: "insufficient_credits"`; the 429 body has only `error`; 408 carries `SCRAPE_TIMEOUT`; 500 `UNKNOWN_ERROR` | mapped by status first, then by code and text |
| not mentioned | two layers: HTTP 200 means the API call worked, `data.metadata.statusCode` is the page's own status | a page status of 401/403/451 → `SITE_BLOCKED`, 404/410 → `INVALID_URL` |

### What the real answer showed (firecrawl.dev, 28 Nov 2026)

Things that are in neither the docs pages nor the SDK type:

| In the real answer | Handling |
| --- | --- |
| each entry of `fonts` has a `role` (`"body"`, `"monospace"`); the mono font appeared only there | fonts are placed by role when `typography` does not name them (this was a bug the real run found: the mono font was missed) |
| `confidence: { buttons: 1, colors: 0.88, overall: 0.94 }` | kept as `meta.providerConfidence` |
| `designSystem: { framework: "tailwind", componentLibrary: "" }` | not used; stays in the raw payload |
| `components.*` also carry `borderRadiusCorners` and `shadow`; `input` has `background` and `textColor`; `borderColor` can be `null` | only background, text colour and radius are read; `"transparent"` is no colour |
| `images.logoHref` | not used |
| the logo is an inline `data:image/svg+xml;utf8,…` picture (4 400 characters), not a link | accepted up to 200 000 characters |
| the screenshot is a signed Google Cloud Storage link (`GoogleAccessId`, `Expires`, `Signature`) | used as is in the app; the signature is dropped from the committed fixture |
| `metadata` carries the page's own meta tags (`og:*`, `twitter:*`, tracing headers) next to Firecrawl's fields (`scrapeId`, `proxyUsed`, `creditsUsed`) | only favicon, og image and site name are read |

Confirmed by it: colours come as uppercase `#RRGGBB`; sizes as `"52px"`; `baseUnit` as a number and `borderRadius`
as `"6px"`; `personality` as documented; `timeout: 40000` in the request is accepted; `creditsUsed` is 1 for the
three formats together. This answer had no `fontWeights`, no `lineHeights`, no `textSecondary` and no `tone`, so
"treat everything as optional" holds.

Still not confirmed: the real bodies of 402 and 429 answers, how a blocked site looks, whether a failed or retried
scrape is billed, and how other sites differ (one site was read).

## Credits per onboarding

The docs say a scrape costs 1 credit and name no extra charge for `branding`, `screenshot` or `markdown`.

- First import of a domain: 1 credit.
- The same domain again within 7 days, in any session: 0 (our cache).
- Each "Re-import": 1 credit.
- Mock mode: 0.

So a normal onboarding costs 1 credit, 2 if the owner re-imports once. The recorded answer confirms it:
`data.metadata.creditsUsed` is 1 for branding, screenshot and markdown together.

## Dependencies

None added. The `firecrawl` SDK was left out on purpose: the app has four dependencies and already calls Tavily and
Ollama with `fetch`; the SDK would bring axios and zod for a single POST. Tests use Node's own runner.

## Known gaps

- One site has been read for real (firecrawl.dev). The error paths (402, 429, blocked sites, timeouts) are tested
  against the documented answers only, and three of the four fixtures are hand-written.
- The profile stays separate: it does not feed `session.tokens`, the decisions, or `master_brand.json`. That is a
  change to the team contract and is left to the owner (see "Open decisions").
- The voice guide only points at the card. Saying a company name while the card is open moves on to the company
  step; the card then stays available but is no longer in the way.
- The company card is not pre-filled with the imported address or brand name.
- A font sample is set in the real font only when it is installed on the computer. No web fonts are loaded.
- `oklch()`, `lab()`, `color()` and CSS variables are dropped as "not a colour we can read".
- An uploaded logo is a local file behind a local route; an agent on another machine cannot fetch it.
- The cache is per domain, as specified: two pages of one site share an entry.
- The SSRF guard looks at the address only. It does not resolve DNS, so a public name that points at a private
  address passes. The fetch itself is done by Firecrawl's servers, not by this machine.
- The app has no linter; "lint" here means `tsc --noEmit`. None was added.
- The routes have no authentication, like the rest of this local app.

## Open decisions

1. Should a saved profile become evidence for the existing pipeline (and so reach `master_brand.json`), or stay a
   separate starting point?
2. Mock default: sample data unless `FIRECRAWL_MOCK=false`. Safe for credits, but adding a key alone does not switch
   to real reads. Flip the default once the key is in everyday use?
3. Keep step 0 as a gate before the company card, or fold it into the company step (one field for the website)?

## Plan (written before the code)

1. Stack found: Next.js 16 app router, React 19, TypeScript 7, npm, no ORM or database. Data is JSON files under `.data/`
   (`src/lib/store.ts`). Env is read once in `src/lib/config.ts`. No test runner and no linter: checks are `tsc --noEmit`
   and small `scripts/check-*.mjs` files that Node runs directly on the `.ts` sources.
2. Branch: the task text names `feature/onboarding-firecrawl-branding`; the owner asked for the `onboarding` branch instead,
   so the commits land there. Nothing goes to `main`.
3. New server code in `src/lib/brandImport/`: `url.ts` (normalise + SSRF guard), `firecrawlClient.ts`
   (`fetchBranding`, timeout, one retry, typed errors, mock mode), `colors.ts` (CSS colour to hex), `normalize.ts`
   (`normalizeBranding`, contrast warnings), `store.ts` (cache, per-session state, profiles), `service.ts`
   (import, save, skip), `tokens.ts` (W3C design tokens and CSS variables).
4. Plain `fetch`, not the `firecrawl` SDK: the app has four dependencies and already talks to Tavily and Ollama with
   `fetch`; the SDK would add axios and zod for one POST. No new dependency.
5. Data model, all new files, nothing existing changes shape:
   `.data/brand-import/cache/<domain>.json` (raw response, 7 days),
   `.data/brand-import/sessions/<sessionId>.json` (draft / saved / skipped),
   `.data/brand-profiles/<id>.json` (`version: 1`, `source: "firecrawl_import"`, final values, raw import kept next to them).
   The `Session` type and `master_brand.json` are not touched. No migration: there is no database.
6. Mock mode: `FIRECRAWL_MOCK=true` reads `fixtures/branding/*.json`. Default is mock everywhere except
   `NODE_ENV=production`. Three hand-written fixtures (complete, sparse, dark) because no key is available yet;
   `npm run brand:record` records one real response once a key is set.
7. API routes: `GET/POST /api/brand-import`, `POST /api/brand-import/save`, `POST /api/brand-import/skip`,
   `GET/POST /api/brand-import/logo`, `GET /api/brand/[id]/tokens`. All answer 404 when the flag is off.
8. UI: one new component `src/components/brand-import.tsx`, shown as step 0 above the company card. It reuses the
   existing card, button, input and note styles; new rules are appended to `globals.css` under one heading.
9. Small edits to existing files: `page.tsx` (render the card, hide the company card until the step is settled),
   `types.ts` + `api/health` (one `brand_import` field so the page knows the flag and the mode), `engine.ts`
   (the guide's opening line when the flag is on), `.env.example`, `package.json` (test script).
10. Tests with Node's built-in runner (`node --test`), no new dependency. A setup file blocks `fetch`, so no test can
    reach the real API.
11. Optional export endpoint is included (cheap once the profile exists).
