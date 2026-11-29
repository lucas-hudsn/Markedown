// Web research on the company name through Tavily.
// With TAVILY_API_KEY it uses the key; without, Tavily's keyless mode (small shared daily cap).
// Everything that comes back is untrusted text: it is only ever handed to a model
// that has no tools and must answer inside a fixed schema.

import { config } from "./config";
import { handleOf, instagramUrl, isNameItself, namedLike } from "./social/handle";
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

/** "Zeit für Brot" → "zeitfuerbrot" (German spelling of umlauts, as domains write them). */
const translit = (s: string) =>
  s.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]/g, "");
/** Both spellings a domain may use: "zeitfuerbrot" and "zeitfurbrot" (accents simply dropped). */
const nameKeys = (s: string) => [...new Set([translit(s), s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "")])];

/** The hosts among search results that pass the own-site test: a domain named like the company, and a title that carries the name. */
function ownHosts(name: string, results: { url?: string; title?: string }[]): string[] {
  const keys = nameKeys(name).filter((k) => k.length >= 3);
  const hosts: string[] = [];
  if (!keys.length) return hosts;
  for (const r of results) {
    const host = r.url ? hostOf(r.url) : null;
    if (!host || !keys.includes(siteDomain(host).split(".")[0])) continue;
    if (r.title) {
      const titleKeys = nameKeys(r.title);
      if (!keys.some((k) => titleKeys.some((t) => t.includes(k)))) continue;
    }
    hosts.push(host);
  }
  return hosts;
}

/**
 * Another domain of the company besides its website's, seen in the search results (bahn.de next to deutschebahn.com).
 * Same test as for the own site, or the website on Tavily's company card. At most one, the first.
 */
export function otherOwnDomain(name: string, site: string, results: { url?: string; title?: string }[]): string | undefined {
  const host = hostOf(site);
  const main = host ? siteDomain(host) : "";
  const found = ownHosts(name, results).map(siteDomain).find((d) => d !== main);
  if (found) return found;
  // Often the other domain is not among the hits at all, only on Tavily's company card ("Website: www.deutschebahn.com").
  const card = hostOf(cardSite(name, results) ?? "");
  const cardDomain = card ? siteDomain(card) : "";
  return cardDomain && cardDomain !== main ? cardDomain : undefined;
}

/**
 * The company's own site among search results: the first one on a domain named like the company
 * ("telli" → telli.com, not telliind.com) whose title also carries the name.
 */
export function ownSite(name: string, results: { url?: string; title?: string }[]): string | undefined {
  const hosts = ownHosts(name, results);
  // the main site rather than jobs.sw.siemens.com, when both were found
  const main = hosts.find((h) => h === siteDomain(h) || h === `www.${siteDomain(h)}`);
  return main ? `https://${main}` : hosts[0] ? `https://www.${siteDomain(hosts[0])}` : undefined;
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
  return ownSite(name, body.results ?? []) ?? cardSite(name, body.results ?? []);
}

/** Tavily's own company card among the results ("Website: www.telekom.com"), for a company whose domain is not its full name. */
export function cardSite(name: string, results: { url?: string; title?: string; content?: string }[]): string | undefined {
  for (const r of results) {
    if (!/^https:\/\/tavily\.com\/knowledge\/company\//.test(r.url ?? "") || (r.title ?? "").trim().toLowerCase() !== name.trim().toLowerCase()) continue;
    const host = hostOf(/Website:\s*(\S+)/i.exec(r.content ?? "")?.[1] ?? "");
    if (host && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) return `https://${host}`;
  }
  return undefined;
}

// a path segment such as /brand, /brand-kit, /branding, /press, /press-kit, /media-kit, /style-guide, /logos (not /brands)
const BRAND_PATH = /(^|\/)(brand(-[a-z-]+|ing|book)?|press(-?kit|-?room)?|media-?kit|style-?guide|design-?system|logos?)(\/|$)/i;
// An article about a brand, a login wall or a PDF is not a page that shows the brand: /blog/…, /posts/2022/07/…, /auth
// (also /blog.html and /news-mwc-2025.html), nor is a template or a course that has "design system" in its name.
const NOT_A_SOURCE = /(^|\/)(blog|posts?|news|newsroom|press-releases?|stories|insights|articles?|magazine|jobs|careers?|history|templates?|learn|courses?|auth|login|signin|sso)([-.][^/]*)?(\/|$)|\/20\d\d(\/|-)|\.pdf$/i;
const BRAND_TITLE = /brand (kit|guide|guidelines|assets|hub|portal|identity)|press kit|media kit|style guide|design system/i;

/**
 * Pages on the company's own site that explain the brand itself: a brand kit, a press kit, a style guide.
 * One search restricted to the site's domain; a page counts only if its address or title says what it is.
 */
async function findBrandPages(name: string, site: string, seen: SearchHit[] = []): Promise<{ title: string; url: string; snippet: string }[]> {
  const host = hostOf(site);
  if (!host) return [];
  const domain = siteDomain(host);
  const search = async (d: string): Promise<SearchHit[]> => {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ query: `${name} brand kit, brand guidelines, logo, colours, typography, press kit`, search_depth: "basic", max_results: 6, include_domains: [d] }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return [];
    return ((await res.json().catch(() => ({}))) as TavilySearch).results ?? [];
  };
  // One more search for another own domain the research already saw (bahn.de: also deutschebahn.com), not more.
  const extra = otherOwnDomain(name, site, seen);
  const [main, more] = await Promise.all([search(domain), extra ? search(extra).catch(() => []) : []]);
  return mergeBrandPages(pickBrandPages(main, domain), extra ? pickBrandPages(more, extra) : []);
}

/** Pages of the website's domain and of another own domain: the best of each first, so the second domain is not crowded out by the cap of two. */
export function mergeBrandPages<T extends { url: string }>(main: T[], other: T[]): T[] {
  const all = [main[0], other[0], ...main.slice(1), ...other.slice(1)].filter((p): p is T => !!p);
  return all.filter((p, i) => all.findIndex((x) => x.url === p.url) === i).slice(0, 2);
}

// A press release or news story: a headline as the address (6+ words) or a title that announces something.
const ARTICLE_TITLE = /\b(unveils?|announces?|launch(es|ed)?|introduces?|reveals?|appoints?|wins?)\b/i;
function looksLikeArticle(pathname: string, title: string): boolean {
  const last = pathname.replace(/\/+$/, "").split("/").pop() ?? "";
  return last.split("-").filter(Boolean).length >= 6 || ARTICLE_TITLE.test(title);
}

/** The search hits that are brand pages of the company's own domain (pure, so it can be tested). */
export function pickBrandPages(results: SearchHit[], domain: string): { title: string; url: string; snippet: string }[] {
  const out: { title: string; url: string; snippet: string }[] = [];
  for (const r of results) {
    if (!r.url || (r.score ?? 0) < 0.4) continue;
    let u: URL;
    try {
      u = new URL(r.url);
    } catch {
      continue;
    }
    if (siteDomain(u.hostname) !== domain || u.pathname === "/" || NOT_A_SOURCE.test(u.pathname)) continue;
    if (!BRAND_PATH.test(u.pathname) && (!BRAND_TITLE.test(r.title ?? "") || looksLikeArticle(u.pathname, r.title ?? ""))) continue;
    const clean = `${u.origin}${u.pathname}`.replace(/\/+$/, "");
    if (!out.some((x) => x.url === clean)) out.push({ title: (r.title ?? clean).slice(0, 120), url: clean, snippet: (r.content ?? "").replace(/\s+/g, " ").slice(0, 300) });
  }
  return out.slice(0, 2);
}

// ------------------------------------------------------------------------------------ design system

// Legal forms and filler that are part of a company's name but not of its domain ("Siemens AG" → siemens).
const LEGAL = /\b(ag|se|gmbh|mbh|kg|kgaa|ohg|ug|inc|corp|corporation|co|company|ltd|limited|llc|plc|sa|sas|nv|bv|spa|ab|oy|as|group|gruppe|holding|holdings)\b\.?/gi;
const squash = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

// Words a company shares with many others: never a name for its domain on their own.
const GENERIC = /^(bank|group|gruppe|systems?|international|global|digital|services?|solutions|technolog(y|ies)|industries|motors?|energy|media|insurance|airlines?|pharma|software|labs?|deutschland|germany|europe)$/;

/**
 * The names a company's own domains carry: "Deutsche Bahn" + bahn.de → deutschebahn, bahn;
 * "Deutsche Telekom" → deutschetelekom, telekom (the last word, when it is a name and not a kind of company).
 */
function companyKeys(name: string, site?: string, more: string[] = []): string[] {
  const plain = name.replace(LEGAL, " ").trim();
  const keys = [squash(name), squash(plain), translit(name), translit(plain), ...more];
  const last = squash(plain.split(/\s+/).pop() ?? "");
  if (last.length >= 5 && !GENERIC.test(last)) keys.push(last);
  const host = site ? hostOf(site) : null;
  if (host) keys.push(siteDomain(host).split(".")[0]);
  return [...new Set(keys)].filter((k) => k.length >= 3);
}

// Where a design system says what it is: in a host label (design-system.deutschebahn.com, designsystem.porsche.com,
// brand.example.com), in the path (/design-system, /storybook), in the title, or only in the text of the page.
const DS_HOST = /^(design(-?systems?)?|designsystem|styleguide|style-guide|brand|brandportal|storybook|ux|ui)$|design-?system/i;
const DS_PATH = /(^|\/)(design-?systems?|design-?language|design-?tokens|style-?guide|storybook|brand-?guidelines?)(\/|$)/i;
const DS_TEXT = /design[- ]systems?|design language|design tokens?|component library|style ?guide|storybook/i;
// bosch-ux.com, telekom-design.com: the company's name with what the site is
const DS_AFFIX = "(ux|ui|design|designsystem|design-system|brand|styleguide)";
// Hosts where anyone can publish under a company's name; a page there is about the design system, not the design system.
const SHARED_HOSTS = /(^|\.)(github\.com|gitlab\.com|npmjs\.com|figma\.com|medium\.com|linkedin\.com|youtube\.com|wikipedia\.org|reddit\.com|behance\.net|dribbble\.com|zeroheight\.com|notion\.site|vercel\.app|netlify\.app|framer\.website|webflow\.io|tavily\.com)$/i;

type SearchHit = { title?: string; url?: string; content?: string; score?: number };

/** Tavily's own company card among the results says "Website: www.telekom.com": one more name the company's domains carry. */
function cardKeys(name: string, results: SearchHit[]): string[] {
  const host = hostOf(cardSite(name, results) ?? "");
  return host ? [siteDomain(host).split(".")[0]] : [];
}

/**
 * The company's own design system among search results. Big companies rarely keep it on the main site:
 * it lives on a subdomain (design-system.deutschebahn.com), on another ending (ix.siemens.io, telekom.design),
 * on a domain with its own name (carbondesignsystem.com) or on GitHub Pages (telekom.github.io/scale).
 * A result counts when
 *   1. its host belongs to the company: the registered domain is named like the company or like its website,
 *      whatever the ending, alone or with what the site is (bosch-ux.com), or it is the company's GitHub Pages host; and
 *   2. host, path, title or text say it is a design system (a product page that has "design" in its name does not).
 * One exception to 1: the front page of a domain that is itself named "…design…" and says whose design system
 * it is ("Carbon is IBM's …"). Galleries describe a company's design system on an inner page, never on their front page.
 * Articles, press releases and login pages are left out, also on the company's own site.
 * Best first: a host or title that says "design system" beats a page that only mentions one; at most one page per host.
 */
export function pickDesignSystemPages(name: string, site: string | undefined, results: SearchHit[]): { title: string; url: string; snippet: string }[] {
  const keys = companyKeys(name, site, cardKeys(name, results));
  if (!keys.length) return [];
  const named = new RegExp(`(^|[^a-z0-9])${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "[^a-z0-9]+")}([^a-z0-9]|$)`, "i");
  const ranked: { title: string; url: string; snippet: string; host: string; rank: number; depth: number }[] = [];
  for (const r of results) {
    let u: URL;
    try {
      u = new URL(r.url ?? "");
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || NOT_A_SOURCE.test(u.pathname)) continue;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (SHARED_HOSTS.test(host)) continue;
    const labels = host.split(".");
    if (labels.length < 2) continue;
    const label = labels[labels.length - 2];
    const tld = labels[labels.length - 1];
    const affixed = keys.some((k) => new RegExp(`^(${k}-?${DS_AFFIX}|${DS_AFFIX}-?${k})$`).test(label));
    const own = keys.includes(label) || keys.includes(squash(label)) || affixed;
    // <company>.github.io: the account name is the company's
    const pages = /\.github\.io$/.test(host) && keys.includes(squash(labels[0]));
    const title = (r.title ?? "").trim();
    const text = (r.content ?? "").replace(/\s+/g, " ");
    const depth = u.pathname.split("/").filter(Boolean).length;
    // carbondesignsystem.com: not named like the company, but a design system's own front page that names it
    const namesIt = !own && !pages && depth === 0 && /design/.test(label) && named.test(`${title} ${text}`);
    if (!own && !pages && !namesIt) continue;
    const sub = own ? labels.slice(0, -2) : [];
    const inHost = sub.some((l) => DS_HOST.test(l)) || affixed || namesIt || (own && tld === "design");
    const inPath = DS_PATH.test(u.pathname);
    const inTitle = DS_TEXT.test(title);
    const inText = DS_TEXT.test(text);
    if (!inHost && !inPath && !inTitle && !inText) continue;
    // on a general site (developer.siemens.com, ibm.com/design/language) the design system sits near the top, not five folders down
    if (!inHost && depth > 3) continue;
    const rank = (inHost ? 6 : 0) + (inTitle ? 3 : 0) + (inPath ? 2 : 0) + (inText ? 1 : 0) + (r.score ?? 0) - Math.min(depth, 4) * 0.25;
    const clean = `${u.origin}${u.pathname}`.replace(/\/+$/, "");
    ranked.push({ title: (title || clean).slice(0, 120), url: clean, snippet: text.slice(0, 300), host, rank, depth });
  }
  // hosts by their best page; of one host, the page nearest its front (telekom.design, not one of its pages)
  const best = (h: string) => Math.max(...ranked.filter((x) => x.host === h).map((x) => x.rank));
  ranked.sort((a, b) => (a.host === b.host ? a.depth - b.depth || b.rank - a.rank : best(b.host) - best(a.host)));
  const out: { title: string; url: string; snippet: string }[] = [];
  const hosts = new Set<string>();
  for (const { host, rank: _rank, depth: _depth, ...page } of ranked) {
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
  const keys = companyKeys(name, site, cardKeys(name, results));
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
 * this page"), so the search never returns them, while the address is right there. A host counts only if
 *   - it answers with a page and stays where it is: a domain that sends every unknown name to its front page does not;
 *   - the page names the company somewhere other than in its own address. A forgotten subdomain can be taken over by
 *     a stranger (styleguide.adobe.com showed "subdomain takeover by …" on 2026-11-28); such a page must never be
 *     read as the brand. This also drops empty shells that only say "Brand" (styleguide.audi.com).
 */
export function probedPageIsCompanys(name: string, site: string, host: string, html: string): boolean {
  const text = html.toLowerCase().split(host.toLowerCase()).join(" ");
  if (/takeover|hacked|pwned|domain (is )?for sale|parked/i.test(htmlTitle(html))) return false;
  const words = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "[^a-z0-9]*");
  return new RegExp(words).test(text) || companyKeys(name, site).some((k) => k.length >= 4 && text.includes(k));
}

async function probeDesignSystemHosts(name: string, site: string | undefined): Promise<SearchHit[]> {
  const host = site ? hostOf(site) : null;
  const domain = host ? siteDomain(host) : "";
  if (!/^[a-z0-9-]+\.[a-z]{2,}$/.test(domain)) return [];
  const hits = await Promise.all(
    DS_SUBDOMAINS.map(async (label): Promise<SearchHit | null> => {
      try {
        const res = await fetch(`https://${label}.${domain}/`, { headers: { "User-Agent": "Mozilla/5.0 (compatible; markedown-onboarding)" }, signal: AbortSignal.timeout(5_000) });
        const final = new URL(res.url);
        if (!res.ok || final.hostname.toLowerCase() !== `${label}.${domain}` || NOT_A_SOURCE.test(final.pathname) || !/html/i.test(res.headers.get("content-type") ?? "")) return null;
        const html = (await res.text()).slice(0, 300_000);
        return probedPageIsCompanys(name, site ?? "", `${label}.${domain}`, html) ? { url: final.href, title: htmlTitle(html), content: "", score: 0.5 } : null;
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
      body: JSON.stringify({ query: `"${name}" design system`, search_depth: "basic", max_results: 10 }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return [];
    const results = ((await res.json().catch(() => ({}))) as TavilySearch).results ?? [];
    const homes = await Promise.all(designSystemRepos(name, site, results).map((repo) => repoHomepage(repo).catch(() => null)));
    return [...results, ...homes.filter((h): h is SearchHit => !!h)];
  };
  const [found, probed] = await Promise.all([search().catch(() => []), probeDesignSystemHosts(name, site).catch(() => [])]);
  const pages = pickDesignSystemPages(name, site, [...found, ...probed]);
  if (pages.length || site) return pages;
  // No own site was known, so nothing was asked directly: ask the domain Tavily's company card names.
  const card = cardSite(name, found);
  return card ? pickDesignSystemPages(name, undefined, [...found, ...(await probeDesignSystemHosts(name, card).catch(() => []))]) : pages;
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

/**
 * Instagram profiles named like the company, from one search restricted to instagram.com (1 search credit). The company's
 * own site rarely links its profile in text a page reader sees, so this is the way to a proposal. Posts and reels are dropped.
 * The query is the bare name: with the word "instagram" added, the five answers for Zeit für Brot were all reels and posts, no profile.
 * A profile whose name is the company's name comes before one with an affix ("zeitfuerbrot" before "zeitfuerbrot.uk", the UK branch).
 */
export async function findInstagramProfiles(name: string): Promise<{ title: string; url: string; snippet: string }[]> {
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ query: name, search_depth: "basic", max_results: 10, include_domains: ["instagram.com"] }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) return [];
  const results = ((await res.json().catch(() => ({}))) as TavilySearch).results ?? [];
  const out: { title: string; url: string; snippet: string }[] = [];
  for (const r of results) {
    const handle = r.url ? handleOf(r.url) : null;
    if (!handle || !namedLike(handle, name) || out.some((o) => o.url === instagramUrl(handle))) continue;
    out.push({ title: (r.title ?? handle).slice(0, 120), url: instagramUrl(handle), snippet: (r.content ?? "").replace(/\s+/g, " ").slice(0, 200) });
  }
  return out.sort((x, y) => Number(isNameItself(handleOf(y.url) ?? "", name)) - Number(isNameItself(handleOf(x.url) ?? "", name))).slice(0, 2);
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
    const site = website || ownSite(name, body.results ?? []) || cardSite(name, body.results ?? []) || (await findOwnSite(name).catch(() => undefined));
    // Read its front page (1 credit per 5 URLs), look for its brand pages and for its design system, all at once.
    // The design system is searched for even when no own site was found: it has an address of its own.
    const [page, onSite, designSystem, instagram] = await Promise.all([
      site ? extractPage(site).catch(() => null) : null,
      site ? findBrandPages(name, site, body.results ?? []).catch(() => []) : [],
      findDesignSystem(name, site).catch(() => []),
      findInstagramProfiles(name).catch(() => []),
    ]);
    // The design system first: it is the most exact account of the brand a company publishes.
    const hostOnly = (u: string) => hostOf(u) ?? u;
    const brandPages = [...designSystem, ...onSite].filter((p, i, all) => all.findIndex((x) => hostOnly(x.url) === hostOnly(p.url)) === i || !designSystem.some((d) => hostOnly(d.url) === hostOnly(p.url))).slice(0, 3);
    if (site && page) sources.unshift({ title: `${site} (company website)`, url: site, snippet: page.slice(0, 900) });
    // the Instagram search comes after the others: card 2 proposes a profile from it, the rest of the app reads it as one more source
    for (const p of instagram) sources.push(p);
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
