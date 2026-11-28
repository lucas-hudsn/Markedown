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

// ------------------------------------------------------------------------------------ design system

// Legal forms and filler that are part of a company's name but not of its domain ("Siemens AG" → siemens).
const LEGAL = /\b(ag|se|gmbh|mbh|kg|kgaa|ohg|ug|inc|corp|corporation|co|company|ltd|limited|llc|plc|sa|sas|nv|bv|spa|ab|oy|as|group|gruppe|holding|holdings)\b\.?/gi;
const squash = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

/** The names a company's own domains carry: "Deutsche Bahn" + bahn.de → deutschebahn, bahn. */
function companyKeys(name: string, site?: string): string[] {
  const keys = [squash(name), squash(name.replace(LEGAL, " "))];
  const host = site ? hostOf(site) : null;
  if (host) keys.push(siteDomain(host).split(".")[0]);
  return [...new Set(keys)].filter((k) => k.length >= 3);
}

// Where a design system says what it is: in a host label (design-system.deutschebahn.com, designsystem.porsche.com,
// brand.example.com), in the path (/design-system, /storybook), in the title, or only in the text of the page.
const DS_HOST = /^(design(-?systems?)?|designsystem|styleguide|style-guide|brand|brandportal|storybook|ux|ui)$|design-?system/i;
const DS_PATH = /(^|\/)(design-?systems?|design-?language|design-?tokens|style-?guide|storybook|brand-?guidelines?)(\/|$)/i;
const DS_TEXT = /design[- ]systems?|design language|design tokens?|component library|style ?guide|storybook/i;
// Hosts where anyone can publish under a company's name; a page there is about the design system, not the design system.
const SHARED_HOSTS = /(^|\.)(github\.com|gitlab\.com|npmjs\.com|figma\.com|medium\.com|linkedin\.com|youtube\.com|wikipedia\.org|reddit\.com|behance\.net|dribbble\.com|zeroheight\.com|notion\.site|vercel\.app|netlify\.app)$/i;

type SearchHit = { title?: string; url?: string; content?: string; score?: number };

/**
 * The company's own design system among search results. Big companies rarely keep it on the main site:
 * it lives on a subdomain (design-system.deutschebahn.com), on another ending (ix.siemens.io) or on
 * GitHub Pages (telekom.github.io/scale). So a result counts when
 *   1. its host belongs to the company: the registered domain is named like the company or like its website,
 *      whatever the ending, or it is the company's own GitHub Pages host; and
 *   2. host, path, title or text say it is a design system (a product page that has "design" in its name does not).
 * Articles, galleries and agency case studies about the design system fail the first test.
 * Best first: a host or title that says "design system" beats a page that only mentions one; at most one page per host.
 */
export function pickDesignSystemPages(name: string, site: string | undefined, results: SearchHit[]): { title: string; url: string; snippet: string }[] {
  const keys = companyKeys(name, site);
  if (!keys.length) return [];
  const ranked: { title: string; url: string; snippet: string; host: string; rank: number }[] = [];
  for (const r of results) {
    let u: URL;
    try {
      u = new URL(r.url ?? "");
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol)) continue;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (SHARED_HOSTS.test(host)) continue;
    const labels = host.split(".");
    const own = labels.length >= 2 && keys.includes(labels[labels.length - 2]);
    // <company>.github.io: the account name is the company's
    const pages = /\.github\.io$/.test(host) && keys.includes(squash(labels[0]));
    if (!own && !pages) continue;
    const sub = own ? labels.slice(0, -2) : [];
    const title = (r.title ?? "").trim();
    const text = (r.content ?? "").replace(/\s+/g, " ");
    const inHost = sub.some((l) => DS_HOST.test(l));
    const inPath = DS_PATH.test(u.pathname);
    const inTitle = DS_TEXT.test(title);
    const inText = DS_TEXT.test(text);
    if (!inHost && !inPath && !inTitle && !inText) continue;
    // the front of the design system rather than one page deep inside it
    const depth = u.pathname.split("/").filter(Boolean).length;
    const rank = (inHost ? 4 : 0) + (inTitle ? 3 : 0) + (inPath ? 2 : 0) + (inText ? 1 : 0) + (r.score ?? 0) - Math.min(depth, 4) * 0.25;
    const clean = `${u.origin}${u.pathname}`.replace(/\/+$/, "");
    ranked.push({ title: (title || clean).slice(0, 120), url: clean, snippet: text.slice(0, 300), host, rank });
  }
  ranked.sort((a, b) => b.rank - a.rank);
  const out: { title: string; url: string; snippet: string }[] = [];
  const hosts = new Set<string>();
  for (const { host, rank: _rank, ...page } of ranked) {
    if (hosts.has(host)) continue;
    hosts.add(host);
    out.push(page);
  }
  return out.slice(0, 2);
}

/**
 * GitHub repositories among the results that are a design system and name the company. The search often returns
 * the code and not the site (Deutsche Bahn: github.com/db-ux-design-system/core-web); the repository's own
 * "homepage" field then leads to the site. Returns "owner/repo" paths, at most two.
 */
export function designSystemRepos(name: string, site: string | undefined, results: SearchHit[]): string[] {
  const keys = companyKeys(name, site);
  const lower = name.toLowerCase();
  const out: string[] = [];
  for (const r of results) {
    const m = /^https?:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)\/?$/.exec(r.url ?? "");
    if (!m) continue;
    const text = `${r.title ?? ""} ${r.content ?? ""}`;
    if (!DS_TEXT.test(text)) continue;
    const named = text.toLowerCase().includes(lower) || keys.some((k) => squash(m[1]).includes(k));
    if (named && !out.includes(`${m[1]}/${m[2]}`)) out.push(`${m[1]}/${m[2]}`);
  }
  return out.slice(0, 2);
}

/** The homepage a GitHub repository declares, as one more candidate. Anyone can name a repository after a company: pickDesignSystemPages still decides. */
async function repoHomepage(repo: string): Promise<SearchHit | null> {
  const res = await fetch(`https://api.github.com/repos/${repo}`, { headers: { Accept: "application/vnd.github+json", "User-Agent": "markedown-onboarding" }, signal: AbortSignal.timeout(6_000) });
  if (!res.ok) return null;
  const body = (await res.json().catch(() => ({}))) as { homepage?: string | null; description?: string | null };
  return body.homepage ? { url: body.homepage, title: body.description ?? "", content: body.description ?? "", score: 0.5 } : null;
}

// The addresses companies give a design system or brand portal on their own domain.
const DS_SUBDOMAINS = ["design-system", "designsystem", "design", "brand", "styleguide"];
const htmlTitle = (html: string) => (/<title[^>]*>([^<]*)/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim();

/**
 * Asks the company's own domain directly: does design-system.<domain> (and the like) exist?
 * Many design systems are single-page apps a search index holds nothing of ("no information is available for
 * this page"), so the search never returns them, while the address is right there. A host counts only if it
 * answers with a page and stays where it is: a domain that sends every unknown name to its front page does not.
 */
async function probeDesignSystemHosts(site: string | undefined): Promise<SearchHit[]> {
  const host = site ? hostOf(site) : null;
  const domain = host ? siteDomain(host) : "";
  if (!/^[a-z0-9-]+\.[a-z]{2,}$/.test(domain)) return [];
  const hits = await Promise.all(
    DS_SUBDOMAINS.map(async (label): Promise<SearchHit | null> => {
      try {
        const res = await fetch(`https://${label}.${domain}/`, { headers: { "User-Agent": "Mozilla/5.0 (compatible; markedown-onboarding)" }, signal: AbortSignal.timeout(5_000) });
        const final = new URL(res.url);
        if (!res.ok || final.hostname.toLowerCase() !== `${label}.${domain}` || !/html/i.test(res.headers.get("content-type") ?? "")) return null;
        return { url: final.href, title: htmlTitle((await res.text()).slice(0, 20_000)), content: "", score: 0.5 };
      } catch {
        return null; // no such host
      }
    }),
  );
  return hits.filter((h): h is SearchHit => !!h);
}

/**
 * The company's design system, looked for in three places at once, because no single one is reliable:
 *   1. one search of the whole web, not restricted to the company's main domain (that is exactly where a large
 *      company's design system is not);
 *   2. the homepage of a design system repository the search returned;
 *   3. the usual addresses on the company's own domain.
 * pickDesignSystemPages decides what is the company's own. Costs one search credit; 2 and 3 are plain requests.
 */
async function findDesignSystem(name: string, site?: string): Promise<{ title: string; url: string; snippet: string }[]> {
  const search = async (): Promise<SearchHit[]> => {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ query: `${name} design system: components, design tokens, UX guidelines`, search_depth: "basic", max_results: 10 }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return [];
    const results = ((await res.json().catch(() => ({}))) as TavilySearch).results ?? [];
    const homes = await Promise.all(designSystemRepos(name, site, results).map((repo) => repoHomepage(repo).catch(() => null)));
    return [...results, ...homes.filter((h): h is SearchHit => !!h)];
  };
  const [found, probed] = await Promise.all([search().catch(() => []), probeDesignSystemHosts(site).catch(() => [])]);
  return pickDesignSystemPages(name, site, [...found, ...probed]);
}

const norm = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "").toLowerCase();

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
    // Read its front page (1 credit per 5 URLs), look for its brand pages and for its design system, all at once.
    // The design system is searched for even when no own site was found: it has an address of its own.
    const [page, onSite, designSystem] = await Promise.all([
      site ? extractPage(site).catch(() => null) : null,
      site ? findBrandPages(name, site).catch(() => []) : [],
      findDesignSystem(name, site).catch(() => []),
    ]);
    // The design system first: it is the most exact account of the brand a company publishes.
    const brandPages = [...designSystem, ...onSite].filter((p, i, all) => all.findIndex((x) => norm(x.url) === norm(p.url)) === i).slice(0, 3);
    if (site && page) sources.unshift({ title: `${site} (company website)`, url: site, snippet: page.slice(0, 900) });
    // one entry per page: the website's own front page may also be a search result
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
