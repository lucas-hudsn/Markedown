// Web research on the company name through Tavily.
// With TAVILY_API_KEY it uses the key; without, Tavily's keyless mode (small shared daily cap).
// Everything that comes back is untrusted text: it is only ever handed to a model
// that has no tools and must answer inside a fixed schema.

import { config } from "./config";
import type { Company } from "./types";

type TavilySearch = {
  answer?: string;
  results?: { title?: string; url?: string; content?: string; score?: number }[];
  error?: unknown;
};

/** "www.telli.com" → "telli.com". Good enough for the two-label domains companies use; no public-suffix list. */
const siteDomain = (host: string) => host.toLowerCase().replace(/^www\./, "").split(".").slice(-2).join(".");
const hostOf = (url: string): string | null => {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase();
  } catch {
    return null;
  }
};

/**
 * The company's own site among search results: the first one on a domain named like the company
 * ("telli" → telli.com, not telliind.com) whose title also carries the name.
 */
function ownSite(name: string, results: { url?: string; title?: string }[]): string | undefined {
  const key = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (key.length < 3) return undefined;
  for (const r of results) {
    const host = r.url ? hostOf(r.url) : null;
    if (!host || siteDomain(host).split(".")[0] !== key) continue;
    if (r.title && !r.title.toLowerCase().replace(/[^a-z0-9]/g, "").includes(key)) continue;
    return `https://${host}`;
  }
  return undefined;
}

/** A second, narrow search for the company's own site, used when the first search only found pages about it. */
async function findOwnSite(name: string): Promise<string | undefined> {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ query: `${name} official website`, search_depth: "basic", max_results: 6 }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return undefined;
  const body = (await res.json().catch(() => ({}))) as TavilySearch;
  return ownSite(name, body.results ?? []);
}

// a path segment such as /brand, /brand-kit, /branding, /press, /press-kit, /media-kit, /style-guide, /logos (not /brands)
const BRAND_PATH = /(^|\/)(brand(-[a-z-]+|ing|book)?|press(-?kit|-?room)?|media-?kit|style-?guide|design-?system|logos?)(\/|$)/i;
const BRAND_TITLE = /brand (kit|guide|guidelines|assets|hub|portal|identity)|press kit|media kit|style guide|design system/i;

/**
 * Pages on the company's own site that explain the brand itself: a brand kit, a press kit, a style guide.
 * One search restricted to the site's domain; a page counts only if its address or title says what it is.
 */
async function findBrandPages(name: string, site: string): Promise<{ title: string; url: string; snippet: string }[]> {
  const host = hostOf(site);
  if (!host) return [];
  const domain = siteDomain(host);
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ query: `${name} brand kit, brand guidelines, logo, colours, typography, press kit`, search_depth: "basic", max_results: 6, include_domains: [domain] }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) return [];
  const body = (await res.json().catch(() => ({}))) as TavilySearch;
  const out: { title: string; url: string; snippet: string }[] = [];
  for (const r of body.results ?? []) {
    if (!r.url || (r.score ?? 0) < 0.4) continue;
    let u: URL;
    try {
      u = new URL(r.url);
    } catch {
      continue;
    }
    if (siteDomain(u.hostname) !== domain || u.pathname === "/") continue;
    if (!BRAND_PATH.test(u.pathname) && !BRAND_TITLE.test(r.title ?? "")) continue;
    const clean = `${u.origin}${u.pathname}`.replace(/\/+$/, "");
    if (!out.some((x) => x.url === clean)) out.push({ title: (r.title ?? clean).slice(0, 120), url: clean, snippet: (r.content ?? "").replace(/\s+/g, " ").slice(0, 300) });
  }
  return out.slice(0, 2);
}

function headers(): Record<string, string> {
  return config.tavily.apiKey
    ? { "Content-Type": "application/json", Authorization: `Bearer ${config.tavily.apiKey}` }
    : { "Content-Type": "application/json", "X-Tavily-Access-Mode": "keyless" };
}

function errorText(status: number, body: unknown): string {
  const e = (body as { error?: { code?: string; message?: string } | string; detail?: { error?: string } })?.error;
  const code = typeof e === "object" && e ? e.code : undefined;
  if (code === "daily_cap_reached") return "Tavily's keyless daily limit is used up on this network. Add TAVILY_API_KEY to .env.local.";
  if (status === 401) return "Tavily rejected the API key.";
  const msg = typeof e === "string" ? e : typeof e === "object" && e ? e.message : undefined;
  return `Tavily answered HTTP ${status}${msg ? ": " + String(msg).slice(0, 140) : ""}`;
}

export async function researchCompany(name: string, website?: string): Promise<Company["research"]> {
  const mode: "key" | "keyless" = config.tavily.apiKey ? "key" : "keyless";
  const query = `${name} company: what it does, products or services, industry, customers`;
  try {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        query,
        search_depth: "basic",
        max_results: 5,
        include_answer: true,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as TavilySearch;
    if (!res.ok) return { provider: "tavily", mode: "unavailable", query, sources: [], error: errorText(res.status, body) };

    const sources = (body.results ?? [])
      .filter((r) => r.url)
      .map((r) => ({ title: (r.title ?? r.url ?? "").slice(0, 120), url: r.url as string, snippet: (r.content ?? "").replace(/\s+/g, " ").slice(0, 400) }));

    // The company's own site: the one the user typed, else the search result on a domain named like the company.
    const site = website || ownSite(name, body.results ?? []) || (await findOwnSite(name).catch(() => undefined));
    // Read its front page (1 credit per 5 URLs) and look for its brand pages, both at once.
    const [page, brandPages] = site
      ? await Promise.all([extractPage(site).catch(() => null), findBrandPages(name, site).catch(() => [])])
      : [null, []];
    if (site && page) sources.unshift({ title: `${site} (company website)`, url: site, snippet: page.slice(0, 900) });
    // one entry per page: the website's own front page may also be a search result
    const norm = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "").toLowerCase();
    const unique = sources.filter((x, i) => sources.findIndex((y) => norm(y.url) === norm(x.url)) === i);
    return { provider: "tavily", mode, query, answer: body.answer?.slice(0, 600), sources: unique, website: site, brand_pages: brandPages };
  } catch (err) {
    return {
      provider: "tavily",
      mode: "unavailable",
      query,
      sources: [],
      error: err instanceof Error ? `Tavily could not be reached (${err.message}).` : "Tavily could not be reached.",
    };
  }
}

async function extractPage(url: string): Promise<string | null> {
  const full = /^https?:\/\//i.test(url) ? url : `https://${url}`;
  const res = await fetch("https://api.tavily.com/extract", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ urls: [full], format: "text" }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;
  const body = (await res.json()) as { results?: { raw_content?: string }[] };
  return body.results?.[0]?.raw_content?.replace(/\s+/g, " ") ?? null;
}
