// Firecrawl's brand scan of a website as one more source for the onboarding (experiment, FEATURE_BRAND_IMPORT).
//
// The scan is turned into the same Measurement a web page read by our own headless browser gives, so it goes
// through the one pipeline: evidence, tokens, "which one is right?" questions, the brand file. It is a second
// reader of the company's own site, not a second opinion on what the brand is: what it reads is evidence like any
// other, and the roles it names ("primary", "accent") are hints. A hint names a role and adds no weight.
//
// Firecrawl says which values a page uses, not how much of the page each one covers. Where the pipeline needs
// an area, a fixed and small one is taken (see the constants), so sources that were really measured outweigh it.

import { createHash } from "node:crypto";
import type { Measurement } from "../measure";
import type { PageLabel } from "../types";
import { toHex } from "./colors";
import { brandImportEnabled, firecrawlMock } from "./config";
import { fetchBranding, recordedAnswer, type FetchBrandingOptions } from "./firecrawlClient";
import { normalizeBranding, px } from "./normalize";
import { readCache, readCachedScreenshot, writeCache, writeCachedScreenshot } from "./store";
import { BrandImportError, type BrandDraft, type RawBranding } from "./types";
import { normalizeUrl } from "./url";

/** The window our own reader opens a page in (webpage.ts). The scan's page is taken to be at least this big. */
const VIEW = { width: 1440, height: 900 };
/** A brand colour Firecrawl names counts as one element of button size. It reports no areas. */
const BUTTON_AREA = 160 * 44;
/** Text never covers more than a quarter of the page it is set on: the page is taken to be that much larger. */
const TEXT_SHARE = 0.25;
/** How long the company step waits for the scan before going on without it. */
const SCAN_BUDGET_MS = 45_000;
const SHOT_MAX_BYTES = 8 * 1024 * 1024;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): Record<string, unknown> => (isObject(v) ? v : {});
const letters = (s: string) => s.replace(/\s+/g, "").length;

/** Markdown → the words a visitor reads: no link targets, no images, no markup. */
function plain(markdown: string): { headings: string[]; body: string[] } {
  const headings: string[] = [];
  const body: string[] = [];
  for (const line of markdown.split("\n")) {
    const text = line
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[*_`>|]/g, "")
      .trim();
    const h = /^#{1,3}\s+(.*)$/.exec(text);
    if (h) headings.push(h[1].trim());
    else if (text && !/^[-=#\s]+$/.test(text)) body.push(text.replace(/^[-+]\s+/, ""));
  }
  return { headings, body };
}

/** What Firecrawl read, in the shape of a measured web page. */
export function scanToMeasurement(raw: RawBranding, draft: BrandDraft = normalizeBranding(raw)): Measurement {
  const c = draft.colors;
  const t = draft.typography;
  const components = obj(obj(raw.branding).components);
  const over = c.background ?? "#FFFFFF";
  const bodySize = t.scale.body ?? 16;
  const headingSize = t.scale.h1 ?? t.scale.h2 ?? Math.round(bodySize * 2);

  // text: how much of it there is comes from the page's own words, how it is set from Firecrawl's reading
  const words = plain(raw.markdown ?? "");
  // a page whose text has no headline still has its title
  const title = typeof raw.metadata.ogTitle === "string" ? raw.metadata.ogTitle : typeof raw.metadata.title === "string" ? raw.metadata.title : "";
  if (!words.headings.length && title.trim()) words.headings.push(title.replace(/\s+/g, " ").trim().slice(0, 200));
  const runs: Measurement["runs"] = [];
  if (c.text) {
    const run = (family: string | null, size: number, lines: string[], style: string) => {
      const chars = letters(lines.join(""));
      if (family && chars) runs.push({ page: 1, family, raw_font: family, style, serif: false, size, color: c.text!, chars, sample: (lines[0] ?? "").slice(0, 60) });
    };
    run(t.headingFont, headingSize, words.headings, (t.weights.bold ?? 700) >= 600 ? "Bold" : "Regular");
    run(t.bodyFont, bodySize, words.body, "Regular");
  }
  const textArea = runs.reduce((sum, r) => sum + r.chars * r.size * r.size * 0.45, 0);
  const pageArea = Math.max(VIEW.width * VIEW.height, Math.round(textArea / TEXT_SHARE));

  // shapes: the page background covers the page; every brand colour counts as one button
  const fills: Measurement["fills"] = [];
  if (c.background) fills.push({ page: 1, color: c.background, area: pageArea, thin: false, background: true });
  const button = (key: string) => {
    const b = obj(components[key]);
    const fill = toHex(b.background, over);
    if (!fill && !toHex(b.textColor, over)) return null;
    const radius = px(b.borderRadius) ?? 0;
    return { fill, text: toHex(b.textColor, fill ?? over), border: toHex(b.borderColor, over), radius: Math.min(radius, 9999), pill: radius >= 999, count: 1 };
  };
  const buttons = [button("buttonPrimary"), button("buttonSecondary")].filter((b): b is NonNullable<typeof b> => !!b);
  const painted = new Set<string>(c.background ? [c.background] : []);
  for (const color of [c.primary, c.secondary, c.accent, c.surface, c.semantic.link, ...buttons.map((b) => b.fill)]) {
    if (!color || painted.has(color)) continue;
    painted.add(color);
    fills.push({ page: 1, color, area: BUTTON_AREA, thin: false });
  }

  const named = (["primary", "secondary", "accent"] as const).flatMap((role) => (c[role] ? [{ role, value: c[role]!, by: "Firecrawl's brand scan" }] : []));
  return {
    pages: 1,
    page_area: [pageArea],
    page_size: [VIEW.width, Math.round(pageArea / VIEW.width)],
    body_size: bodySize,
    runs,
    fills,
    declared: [], // nothing here is stated in writing by the brand: a scan reads, it does not quote
    text: [[...words.headings, ...words.body].join("\n")],
    unit: "px",
    source: "web",
    headline: words.headings[0] || undefined,
    css: {
      vars: [],
      fonts: [], // which font files the site ships is not something the scan says
      buttons,
      radii: draft.spacing.radius !== null ? [{ radius: draft.spacing.radius, pill: draft.spacing.radius >= 999, count: 1 }] : [],
      named,
    },
  };
}

/** One sentence under the source: what kind of reading this is, and what Firecrawl thinks of the brand's voice. */
function noteOf(draft: BrandDraft): string {
  const v = draft.voice;
  const voice = [v.tone && `tone ${v.tone}`, v.energy && `energy ${v.energy}`, v.audience && `audience ${v.audience}`].filter(Boolean).join(", ");
  const sure = typeof draft.meta.providerConfidence?.overall === "number" ? ` It rates its own reading at ${Math.round(draft.meta.providerConfidence.overall * 100)} %.` : "";
  return `Read by Firecrawl's brand scan, not by our own reader.${voice ? ` Its view of the voice (a model's guess, not the brand's words): ${voice}.` : ""}${sure}`.slice(0, 300);
}

const PNG = [0x89, 0x50, 0x4e, 0x47];

/** The screenshot Firecrawl took, as PNG bytes for the thumbnail. Its link expires after a day, so it is fetched once and kept. */
async function screenshotOf(raw: RawBranding, domain: string, doFetch: typeof fetch): Promise<Uint8Array | null> {
  const kept = await readCachedScreenshot(domain);
  if (kept) return kept;
  if (raw.mock || !raw.screenshot) return null;
  try {
    // the link comes from an outside answer: it must be a public https address, and it is not followed anywhere else
    const { url } = normalizeUrl(raw.screenshot);
    if (!url.startsWith("https://")) return null;
    const res = await doFetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
    if (!res.ok || Number(res.headers.get("content-length") ?? 0) > SHOT_MAX_BYTES) return null;
    const data = new Uint8Array(await res.arrayBuffer());
    if (data.byteLength > SHOT_MAX_BYTES || !PNG.every((b, i) => data[i] === b)) return null;
    await writeCachedScreenshot(domain, data);
    return data;
  } catch {
    return null; // a missing thumbnail is no reason to lose the source
  }
}

/** Shaped like the engine's own measured sources, so `register` takes it as it is. */
export type BrandScanSource = {
  name: string;
  kind: "web";
  url: string;
  bytes: number;
  sha256: string;
  measurement: Measurement;
  pngs: Uint8Array[];
  favicon: string | null;
  labels: PageLabel[];
  mock: boolean;
  fromCache: boolean;
  /** Firecrawl's reading in our own terms, for the preview under the source. */
  draft: BrandDraft;
};

/**
 * Firecrawl's brand scan of `website`, ready to be registered as a source. Never throws: without the flag, without
 * an answer, or after an error the result is null and the onboarding goes on as before.
 *
 * Real mode: one call per domain in seven days (the cache), about one credit.
 * Mock mode: only an answer recorded for exactly this domain is used. The made-up sample brands never are: as a
 * source they would put another company's colours into this one's brand file.
 */
export async function brandScanSource(website: unknown, opts: FetchBrandingOptions & { budgetMs?: number } = {}): Promise<BrandScanSource | null> {
  if (!brandImportEnabled()) return null;
  const work = (async (): Promise<BrandScanSource | null> => {
    const target = normalizeUrl(website);
    const mock = opts.mock ?? firecrawlMock();
    const cached = mock ? null : await readCache(target.domain);
    const raw = cached ? { ...cached.raw, requestedUrl: target.url } : mock ? await recordedAnswer(target.url, opts.fixturesDir) : await fetchBranding(target.url, { ...opts, mock: false });
    if (!raw) return null;
    if (!cached && !raw.mock) await writeCache(target.domain, raw);

    const draft = normalizeBranding(raw);
    const measurement = scanToMeasurement(raw, draft);
    if (!measurement.fills.length && !measurement.runs.length) return null; // the scan found nothing to weigh
    const shot = await screenshotOf(raw, target.domain, opts.fetchImpl ?? fetch);
    return {
      name: `${target.domain} (Firecrawl brand scan${raw.mock ? ", recorded answer" : ""})`.slice(0, 80),
      kind: "web",
      url: target.url,
      bytes: measurement.text[0].length,
      // not the address alone: the page read by our own browser has that hash, and both are sources
      sha256: createHash("sha256").update(`firecrawl-brand-scan:${target.domain}`).digest("hex"),
      measurement,
      pngs: shot ? [shot] : [],
      favicon: draft.assets.faviconUrl,
      labels: [{ page: 1, doc_type: "website", doc_type_label: "Website", confidence: 0, note: noteOf(draft) }],
      mock: raw.mock,
      fromCache: !!cached,
      draft,
    };
  })().catch((err: unknown) => {
    // the code and Firecrawl's status only: never the key, never the response body
    console.error(`[brand-scan] ${err instanceof BrandImportError ? `${err.code}${err.status ? ` (HTTP ${err.status})` : ""}` : "failed"}`);
    return null;
  });
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), opts.budgetMs ?? SCAN_BUDGET_MS).unref());
  return Promise.race([work, late]);
}
