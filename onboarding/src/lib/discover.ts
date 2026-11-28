// Finding where a company's brand truth lives, starting from one web address.
// The homepage is opened once in headless Chrome (links, <head>, JSON-LD); after that a small,
// polite set of plain requests checks robots.txt, a random control path, a few sub-domains, the
// sitemap and a handful of well-known paths. The result is a ranked list a person can tick.
// No model is involved, and nothing a page says is obeyed: every string from the web is data.

import dns from "node:dns/promises";
import { checkPublicUrl, openPage } from "./webpage";

export type DiscoveredSource = {
  url: string;
  kind: "homepage" | "brand-guide" | "design-system" | "press" | "about" | "pdf" | "hosted-portal" | "other";
  title: string; // link text or page title, cleaned, ≤ 80 chars
  why: string; // plain words: where it was found
  score: number; // 0..1
  gated: boolean; // answers with a login wall / 401 / 403 / redirect to a sign-in page
  measurable: boolean; // an HTML page the app can open and measure now
  default_on: boolean; // pre-ticked in the list
};
type Kind = DiscoveredSource["kind"];
type Candidate = Omit<DiscoveredSource, "default_on">;
type Via = "footer" | "header" | "body" | "data" | "subdomain" | "path" | "sitemap";

const UA = "MarkedownOnboarding/0.1 (brand onboarding; reads public pages)";
const SUBDOMAINS: [string, Kind][] = [["brand", "brand-guide"], ["design", "design-system"], ["styleguide", "brand-guide"], ["press", "press"], ["newsroom", "press"], ["media", "press"], ["brandportal", "brand-guide"], ["markenportal", "brand-guide"], ["ci", "brand-guide"]];
// guide-grade guesses first: the budget may run out before the end of the list
const PATH_GUESSES = ["/brand", "/brand-assets", "/styleguide", "/press", "/presse", "/newsroom", "/media", "/design", "/about", "/ueber-uns", "/marke", "/press-kit", "/brand-guidelines", "/design-system", "/unternehmen", "/medien"];

// ----------------------------------------------------------------------------- vocabulary (English and German)

// One list serves link texts and path segments ("brand-assets" is read as "brand assets"). First match wins.
// Phrases may sit inside a short text; single words must be the whole text, so "Our brands" or a headline never match.
const VOCAB: [Kind, number, RegExp][] = [
  ["brand-guide", 1, /\b(brand ?(assets?|guidelines?|guide|cent(er|re)|portal|kit|resources|hub|identity|manual|book)|style ?guides?|corporate (design|identity)|visual identity|cd manual|ci (portal|manual)|markenportal|markenauftritt|markenhandbuch|gestaltungsrichtlinien|designrichtlinien|logo ?downloads?)\b/],
  ["brand-guide", 0.9, /^(brand|branding|our brand|marke|die marke|unsere marke|ci|logos?)$/],
  ["design-system", 0.95, /\b(design ?system|design tokens|storybook|pattern library|component library)\b/],
  ["design-system", 0.6, /^design$/],
  ["press", 1, /\b(press ?kit|media ?kit|pressekit|pressemappen?|medienmappen?|bildmaterial|pressefotos?|press ?(room|cent(er|re)|area)|pressebereich|pressecenter|presseportal|news ?room|media ?(cent(er|re)|library|resources)|mediencenter|mediathek)\b/],
  ["press", 0.9, /^(press|presse|media|medien|news)( (and|und) (press|presse|media|medien|news))?$/],
  ["about", 0.9, /^(about|about us|company|our company|who we are|über uns|ueber uns|uber uns|wir über uns|unternehmen|das unternehmen)$/],
  ["other", 0.8, /^(downloads|download ?(cent(er|re)|bereich)|geschäftsbericht|geschaeftsbericht|annual report)$/],
];
const PDF_GOOD = /\bbrand|style ?guide|guidelines?\b|corporate design|\blogo|\bmarke\b|markenhandbuch|gestaltung|\b(cd|ci|design) manual/;
const PDF_REPORT = /annual report|geschäftsbericht|geschaeftsbericht|press ?kit|pressemappe|factsheet|fact sheet|imagebrosch|company profile/;
const PDF_LEGAL = /\b(agb\b|terms|privacy|datenschutz|impressum|cookie|widerruf|polic|bedingungen|legal|compliance|code of conduct)/;
const NOT_A_PAGE = /\.(zip|png|jpe?g|svg|gif|webp|avif|ico|mp[34]|mov|docx?|pptx?|xlsx?|css|js|json|xml|ics|woff2?)$/i;
const DESIGN_CSS = /design-?system|design-?tokens?|[/._-]tokens?[._-]|[/._-]theme\.(min\.)?css/i;
const SIGN_IN = /(^|[/.\-_])(login|log-in|signin|sign-in|sso|auth|oauth2?|saml2?|adfs|idp|authorize|anmelden|anmeldung)([/.\-_?]|$)/i;
const YEAR = /^(19|20)\d\d$/;

/** Lower case, "&" spelled out, separators and punctuation turned into single spaces. */
const plain = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// What a link is, judged by its text and by the last segment of its path. A path only counts for a hub:
// at most three segments and no year in it, because every news article sits under /newsroom/.
export function classify(text: string, url: URL): { kind: Kind; weight: number; both: boolean } | null {
  const match = (s: string) => VOCAB.find(([, , re]) => re.test(s));
  const segs = url.pathname.split("/").filter(Boolean);
  let leaf = (segs[segs.length - 1] ?? "").replace(/\.(html?|php|aspx?)$/i, "");
  try { leaf = decodeURIComponent(leaf); } catch { /* keep the raw segment */ }
  const words = plain(text);
  const t = words && words.split(" ").length <= 5 ? match(words) : undefined;
  const p = segs.length <= 3 && !segs.some((s) => YEAR.test(s)) ? match(plain(leaf)) : undefined;
  const best = t && p ? (t[1] >= p[1] ? t : p) : (t ?? p);
  return best ? { kind: best[0], weight: best[1], both: !!t && !!p && t[0] === p[0] } : null;
}

// ----------------------------------------------------------------------------- URLs and hosts

/** "www.shop.example.co.uk" → "example.co.uk". A short built-in rule instead of the full public-suffix list. */
export function registrableDomain(host: string): string {
  const parts = host.toLowerCase().replace(/\.$/, "").split(".");
  const twoPart = parts.length >= 3 && parts[parts.length - 1].length === 2 && /^(co|com|org|net|ac|gov|edu|or|gv|ne)$/.test(parts[parts.length - 2]);
  return parts.slice(twoPart ? -3 : -2).join(".");
}

/** One key per page: no scheme, no "www.", no trailing slash, no fragment, no tracking parameters. */
export function normaliseUrl(input: string | URL): string {
  const u = new URL(input.toString());
  const query = [...u.searchParams].filter(([k]) => !/^(utm_|mc_|gclid$|fbclid$|ref$)/i.test(k)).map(([k, v]) => `${k}=${v}`).sort().join("&");
  const path = u.pathname.replace(/\/(index\.(html?|php))?$/i, "").toLowerCase();
  return u.hostname.toLowerCase().replace(/^www\./, "") + path + (query ? `?${query}` : "");
}

// Tested against "host/path". A vendor's own marketing site (www.frontify.com) is not a customer portal.
const PORTALS: [string, RegExp][] = [
  ["Frontify", /^(?!www\.)[^/]+\.frontify\.com\//],
  ["Bynder", /^(?!www\.)[^/]+\.(get)?bynder\.com\//],
  ["Brandfolder", /^([^/]+\.)?brandfolder\.com\/./],
  ["Brandpad", /^([^/]+\.)?brandpad\.io\/./],
  ["zeroheight", /^(?!www\.)[^/]+\.zeroheight\.com\//],
  ["Notion", /^[^/]+\.notion\.site\//],
  ["GitBook", /^[^/]+\.gitbook\.io\//],
  ["Chromatic", /^(?!www\.)[^/]+\.chromatic\.com\//],
  ["GitHub Pages", /^[^/]+\.github\.io\//],
  ["Storybook", /^storybook\.|\/storybook(\/|$)/],
];
const BRAND_PORTALS = /Frontify|Bynder|Brandfolder|Brandpad|zeroheight|Storybook|Chromatic/;

/** The hosted brand or design-system service an address belongs to, or null. */
export function portalName(host: string, path = "/"): string | null {
  return PORTALS.find(([, re]) => re.test(host.toLowerCase() + (path.startsWith("/") ? path : `/${path}`)))?.[0] ?? null;
}

/** A checked public http(s) address, or null. Every address this module requests or lists goes through here. */
function publicUrl(s: string): URL | null {
  try { return /^https?:\/\//i.test(s) ? checkPublicUrl(s) : null; } catch { return null; }
}

/** What "this company's site" means for one run: its registrable domain and which addresses are just the homepage. */
function siteOf(home: URL) {
  const domain = registrableDomain(home.hostname);
  const homeKey = normaliseUrl(home);
  return {
    domain,
    own: (u: URL) => registrableDomain(u.hostname) === domain,
    // the root of the main host is the homepage too, even when the site forwarded us to a start page below it
    isHome: (u: URL) => normaliseUrl(u) === homeKey || (u.pathname.length <= 1 && !u.search && u.hostname.replace(/^www\./, "") === domain),
  };
}

function cleanTitle(s: string): string {
  const t = s.replace(/&amp;/g, "&").replace(/&(nbsp|#160);/g, " ").replace(/&(#39|#x27|apos);/g, "'").replace(/&quot;/g, '"').replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
}

/** "/en/brand-assets.html" → "Brand assets": a title for pages found without a link text. */
function titleFromPath(u: URL): string {
  const leaf = (u.pathname.split("/").filter(Boolean).pop() ?? u.hostname).replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[-_]+/g, " ");
  return cleanTitle(leaf.charAt(0).toUpperCase() + leaf.slice(1));
}

// ----------------------------------------------------------------------------- robots.txt

export type Robots = { allow: string[]; disallow: string[]; sitemaps: string[]; delay: number };

/** The rules for user-agent "*" plus every Sitemap line. Groups for named crawlers are ignored. */
export function parseRobots(text: string): Robots {
  const out: Robots = { allow: [], disallow: [], sitemaps: [], delay: 0 };
  let agents: string[] = [];
  let inRules = false;
  for (const raw of text.split(/\r?\n/).slice(0, 5000)) {
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(raw.replace(/\s+#.*$|^#.*$/, "").trim());
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2].trim();
    if (key === "sitemap") out.sitemaps.push(value);
    else if (key === "user-agent") {
      if (inRules) agents = []; // a user-agent line after rules starts a new group
      inRules = false;
      agents.push(value);
    } else {
      inRules = true;
      if (!agents.includes("*")) continue;
      if (key === "disallow" && value) out.disallow.push(value);
      else if (key === "allow" && value) out.allow.push(value);
      else if (key === "crawl-delay") out.delay = Number(value) || 0;
    }
  }
  return out;
}

/** The longest matching rule decides; "Allow" wins a tie. "*" and a closing "$" work as in Google's reading. */
export function robotsAllows(rules: Robots, path: string): boolean {
  const pattern = (p: string) => new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
  const longest = (list: string[]) => list.reduce((n, p) => (p.length > n && pattern(p).test(path) ? p.length : n), -1);
  return longest(rules.allow) >= longest(rules.disallow);
}

// ----------------------------------------------------------------------------- scoring and ranking

const BASE: Record<Kind, number> = { homepage: 1, "brand-guide": 0.95, "hosted-portal": 0.9, "design-system": 0.8, press: 0.65, about: 0.5, other: 0.4, pdf: 0.4 };
const VIA: Record<Via, number> = { footer: 1, header: 0.95, subdomain: 1, path: 0.9, body: 0.85, data: 0.8, sitemap: 0.75 };
const WHERE: Record<Via, string> = { footer: "in the footer", header: "in the header menu", body: "on the homepage", data: "in the page's structured data", subdomain: "", path: "", sitemap: "" };

/** Kind × strength of the wording × where it was found; deep pages and dated pages lose points (hubs over leaves). */
export function scoreOf(kind: Kind, weight: number, via: Via, url: URL, both = false): number {
  const segs = url.pathname.split("/").filter(Boolean);
  const s = BASE[kind] * weight * VIA[via] + (both ? 0.05 : 0) - 0.04 * Math.max(0, segs.length - 2) - (segs.some((x) => YEAR.test(x)) ? 0.2 : 0);
  return Math.round(Math.min(1, Math.max(0, s)) * 100) / 100;
}

// Best first, at most 3 per kind (4 PDFs), at most 15; ticks the homepage and up to 4 open guide-grade pages.
// Weak matches are dropped, and so is the same page in another language (/de/brand-kit next to /brand-kit).
export function rank(candidates: Candidate[]): DiscoveredSource[] {
  const perKind = new Map<Kind, number>();
  const variants = new Set<string>();
  const out: DiscoveredSource[] = [];
  let ticked = 0;
  for (const c of [...candidates].sort((a, b) => b.score - a.score || a.url.length - b.url.length)) {
    const n = perKind.get(c.kind) ?? 0;
    const u = new URL(c.url);
    const variant = `${c.kind} ${u.hostname} ${u.pathname.split("/").filter(Boolean).pop() ?? ""}`;
    if (out.length >= 15 || c.score < 0.32 || variants.has(variant) || n >= (c.kind === "pdf" ? 4 : c.kind === "homepage" ? 1 : 3)) continue;
    variants.add(variant);
    perKind.set(c.kind, n + 1);
    const guide = /^(brand-guide|design-system|hosted-portal)$/.test(c.kind) && c.measurable && c.score >= 0.6;
    const default_on = c.kind === "homepage" || (guide && ticked < 4);
    if (default_on && c.kind !== "homepage") ticked++;
    out.push({ ...c, default_on });
  }
  return out;
}

// ----------------------------------------------------------------------------- polite requests

type Ctx = { used: number; max: number; timeout: number; exhausted: boolean; hosts: Map<string, Promise<boolean>>; noHead: Set<string> };
export type Reply = { status: number; url: string; gated: boolean; length: number | null; body: string };

const PRIVATE_IP = /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1?$|f[cd][0-9a-f]{2}:|fe80:|::ffff:)/i;

/** A name that does not resolve costs no request; a name that points into a private network is never asked. */
function hostIsPublic(ctx: Ctx, host: string): Promise<boolean> {
  if (!ctx.hosts.has(host)) ctx.hosts.set(host, dns.lookup(host, { all: true }).then((list) => list.length > 0 && list.every((a) => !PRIVATE_IP.test(a.address)), () => false));
  return ctx.hosts.get(host)!;
}

/** Reads at most `cap` bytes of a text answer and lets go of the rest. Anything binary is never read. */
async function readText(res: Response, cap: number): Promise<string> {
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  try {
    for (let size = 0; reader && size < cap && /html|xml|text/i.test(res.headers.get("content-type") ?? ""); ) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
    }
  } catch { /* a cut connection still leaves the part that arrived */ }
  await reader?.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(0, cap).toString("utf8");
}

// One address, redirects followed by hand (at most 3, each hop checked again). "head" asks for headers only and
// falls back to a short GET where HEAD is refused; "peek" reads the first bytes; "text" reads up to `cap`.
// A redirect to a sign-in page is not followed: it is the answer ("gated").
async function request(ctx: Ctx, target: string, mode: "head" | "peek" | "text", cap = 48_000): Promise<Reply | null> {
  let current = target;
  for (let hop = 0; hop <= 3; hop++) {
    const url = publicUrl(current);
    if (!url || !(await hostIsPublic(ctx, url.hostname))) return null;
    const send = async (head: boolean): Promise<Response | null> => {
      if (ctx.used >= ctx.max) return ((ctx.exhausted = true), null);
      ctx.used++;
      const headers: Record<string, string> = { "user-agent": UA, accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8" };
      if (!head && mode !== "text") headers.range = `bytes=0-${cap - 1}`;
      return fetch(url, { method: head ? "HEAD" : "GET", redirect: "manual", credentials: "omit", headers, signal: AbortSignal.timeout(ctx.timeout) }).catch(() => null);
    };
    const head = mode === "head" && !ctx.noHead.has(url.hostname);
    let res = await send(head);
    if (res && head && [400, 403, 405, 501].includes(res.status)) {
      ctx.noHead.add(url.hostname); // this host does not answer HEAD honestly: ask with a short GET from now on
      res = await send(false);
    }
    if (!res) return null;
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (location) {
      await res.body?.cancel().catch(() => {});
      let next: URL;
      try { next = new URL(location, url); } catch { return null; }
      if (SIGN_IN.test(next.hostname + next.pathname)) return { status: res.status, url: url.toString(), gated: true, length: null, body: "" };
      current = next.toString();
      continue;
    }
    const body = await readText(res, mode !== "head" && res.status < 300 ? cap : 0);
    const declared = Number(res.headers.get("content-length") ?? NaN);
    const status = res.status === 206 ? 200 : res.status;
    return { status, url: url.toString(), gated: status === 401 || status === 403, length: Number.isFinite(declared) ? declared : body ? body.length : null, body };
  }
  return null;
}

/** True when an answer is the site's catch-all page again: same status, and the same final address or the same size. */
export function looksLikeControl(hit: Pick<Reply, "status" | "url" | "length">, control: Pick<Reply, "status" | "url" | "length"> | null): boolean {
  if (!control || hit.status !== control.status) return false;
  return normaliseUrl(hit.url) === normaliseUrl(control.url) || (hit.length !== null && hit.length > 0 && hit.length === control.length);
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

// ----------------------------------------------------------------------------- the script that runs inside the homepage

type PageData = { url: string; title: string; site: string; anchors: { href: string; text: string; zone: "footer" | "header" | "body" }[]; links: { rel: string; href: string }[]; data: string[] };

const PAGE_SCRIPT = `(() => {
  const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim().slice(0, 160);
  const anchors = [];
  for (const a of Array.from(document.querySelectorAll('a[href]')).slice(0, 3000)) {
    if (typeof a.href !== 'string' || !/^https?:/i.test(a.href)) continue;
    const img = a.querySelector('img[alt]');
    const text = clean(a.innerText) || clean(a.getAttribute('aria-label')) || clean(a.getAttribute('title')) || clean(img && img.alt);
    const zone = a.closest('footer, [role="contentinfo"], [class*="footer" i], [id*="footer" i]') ? 'footer' : a.closest('header, nav, [role="banner"], [role="navigation"]') ? 'header' : 'body';
    anchors.push({ href: a.href, text, zone });
  }
  const links = Array.from(document.querySelectorAll('link[rel][href]')).slice(0, 300).map((l) => ({ rel: String(l.rel).toLowerCase(), href: String(l.href) }));
  const site = document.querySelector('meta[property="og:site_name"], meta[name="application-name"]');
  // JSON-LD: only the addresses an organisation names for itself
  const data = [];
  const walk = (v, key, depth) => {
    if (depth > 6 || data.length >= 60) return;
    if (typeof v === 'string') { if ((key === 'url' || key === 'sameAs') && /^https?:/i.test(v)) data.push(v.slice(0, 500)); }
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key, depth + 1));
    else if (v && typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], k, depth + 1);
  };
  for (const s of Array.from(document.querySelectorAll('script[type="application/ld+json"]')).slice(0, 20)) try { walk(JSON.parse(s.textContent || 'null'), '', 0); } catch (e) {}
  return { url: location.href, title: clean(document.title), site: clean(site && site.getAttribute('content')), anchors, links, data };
})()`;

// ----------------------------------------------------------------------------- from the homepage to candidates

const pdfScore = (words: string) => BASE.pdf + (PDF_GOOD.test(words) ? 0.25 : 0) + (PDF_REPORT.test(words) ? 0.1 : 0) - (PDF_LEGAL.test(words) ? 0.2 : 0);

// Everything the loaded homepage names: anchors, JSON-LD addresses and one design-system stylesheet from the <head>.
// Only own-domain and hosted-portal addresses survive; PDFs are listed from their link, never fetched.
export function fromPage(page: PageData, home: URL): Candidate[] {
  const { own, isHome } = siteOf(home);
  const out: Candidate[] = [];
  const consider = (href: string, text: string, via: Via) => {
    const u = publicUrl(href);
    if (!u) return;
    u.hash = "";
    const portal = own(u) ? null : portalName(u.hostname, u.pathname);
    if ((!own(u) && !portal) || isHome(u)) return;
    const base = { url: u.toString(), title: cleanTitle(text) || titleFromPath(u), gated: false };
    const said = text ? `linked as “${cleanTitle(text).slice(0, 50)}” ${WHERE[via]}` : `named ${WHERE[via]}`;
    const hit = classify(text, u);
    if (/\.pdf$/i.test(u.pathname)) {
      const s = pdfScore(plain(`${text} ${u.pathname.split("/").pop() ?? ""}`)) * VIA[via];
      out.push({ ...base, kind: "pdf", why: `PDF ${said}`, score: Math.round(Math.max(0.05, s) * 100) / 100, measurable: false });
    } else if (NOT_A_PAGE.test(u.pathname)) return;
    else if (portal) {
      // a brand-portal vendor is a strong sign by itself; a Notion or GitBook link needs brand wording to rank high
      const weight = hit && hit.kind !== "about" && hit.kind !== "other" ? 1 : BRAND_PORTALS.test(portal) ? 0.85 : 0.4;
      out.push({ ...base, kind: "hosted-portal", why: `${said}, hosted on ${portal}`, score: scoreOf("hosted-portal", weight, via, new URL(u.origin)), measurable: true });
    } else if (hit) out.push({ ...base, kind: hit.kind, why: said, score: scoreOf(hit.kind, hit.weight, via, u, hit.both), measurable: true });
  };
  for (const a of page.anchors ?? []) consider(String(a.href), String(a.text ?? ""), VIA[a.zone] ? a.zone : "body");
  for (const href of page.data ?? []) consider(String(href), "", "data");
  // An app shell may have no useful anchors, but its <head> can name a design-system stylesheet.
  const sheet = (page.links ?? []).find((l) => /stylesheet|preload/.test(l.rel) && /\.css(\?|$)/i.test(l.href) && DESIGN_CSS.test(l.href) && !/wp-content|node_modules/.test(l.href));
  const css = sheet ? publicUrl(sheet.href) : null;
  if (css && own(css)) out.push({ url: css.toString(), kind: "design-system", title: cleanTitle(`Design-system stylesheet (${css.pathname.split("/").pop()})`), why: "stylesheet linked in the page head, named like a design system", score: 0.5, gated: false, measurable: false });
  return out;
}

// ----------------------------------------------------------------------------- discovery

export async function discoverSources(input: string, opts: { maxRequests?: number; timeoutMs?: number } = {}): Promise<{ domain: string; sources: DiscoveredSource[]; notes: string[]; requests: number }> {
  const start = checkPublicUrl(input);
  const ctx: Ctx = { used: 0, max: Math.min(40, Math.max(1, Math.floor(opts.maxRequests ?? 30))), timeout: Math.min(6000, Math.max(500, opts.timeoutMs ?? 6000)), exhausted: false, hosts: new Map(), noHead: new Set() };
  const notes: string[] = [];

  // 1. The homepage in Chrome: script-rendered menus and footers only exist there.
  const page = await openPage(start.toString(), (p) => p.evaluate<PageData>(PAGE_SCRIPT)).catch((err) => {
    notes.push(`The homepage could not be opened in the browser (${err instanceof Error ? err.message : "unknown reason"}); only address guesses were used.`);
    return null;
  });
  const home = publicUrl(page?.url ?? "") ?? start; // a page that ended somewhere private: keep what the user typed
  home.hash = "";
  const { domain, own, isHome } = siteOf(home);
  if (domain !== registrableDomain(start.hostname)) notes.push(`${start.hostname} forwards to ${home.hostname}; that site was read.`);

  // The same page found again keeps its better description. A second route (sitemap, sub-domain, guess) that
  // confirms it earns a small bonus at the end; a link repeated in menu and footer is still one route.
  const found = new Map<string, Candidate>();
  const routes = new Map<string, Set<string>>();
  const add = (c: Candidate, route = "page") => {
    const key = normaliseUrl(c.url);
    const old = found.get(key);
    routes.set(key, (routes.get(key) ?? new Set<string>()).add(route));
    found.set(key, old ? { ...(c.score > old.score ? c : old), gated: c.gated || old.gated, measurable: c.measurable && old.measurable } : c);
  };
  add({ url: home.toString(), kind: "homepage", title: cleanTitle(page?.site || page?.title || "") || home.hostname, why: "the address you entered", score: 1, gated: false, measurable: !!page });
  for (const c of page ? fromPage(page, home) : []) add(c);

  // 2. robots.txt and one address that cannot exist, to learn how this site says "not found".
  const random = `mkd-check-${Math.random().toString(36).slice(2, 12)}`;
  const [robotsReply, control] = await Promise.all([request(ctx, `${home.origin}/robots.txt`, "text", 300_000), request(ctx, `${home.origin}/${random}`, "head")]);
  const robots = parseRobots(robotsReply?.status === 200 && !/<html/i.test(robotsReply.body.slice(0, 500)) ? robotsReply.body : "");

  // 3. Sub-domains where brand portals usually live. A sign-in redirect or a 401/403 is a finding, not an error.
  // Some domains answer under every name: one made-up name shows what that catch-all looks like (the DNS check is free).
  const ghost = `${random}.${domain}`;
  const catchAll = (await hostIsPublic(ctx, ghost)) ? await request(ctx, `https://${ghost}/`, "head") : null;
  const shape = (r: Reply, host: string) => `${r.status} ${r.gated} ${r.length} ${r.url.replace(host, "*")}`;
  await pool(SUBDOMAINS, 4, async ([prefix, kind]) => {
    const host = `${prefix}.${domain}`;
    if (host === home.hostname) return;
    const r = await request(ctx, `https://${host}/`, "head");
    if (!r || (catchAll && shape(r, host) === shape(catchAll, ghost))) return;
    const final = new URL(r.url);
    const guide = kind !== "press"; // a 403 on media.<domain> is a file server, not a login
    if (r.gated ? !guide : r.status !== 200 || isHome(final)) return;
    // one short look at the page itself: its title, and whether it is only a sign-in form
    const peek = r.gated ? null : await request(ctx, r.url, "peek");
    const title = cleanTitle(/<title[^>]*>([^<]{1,200})/i.exec(peek?.body ?? "")?.[1] ?? "");
    const gated = r.gated || !!peek?.gated || (/<input[^>]+type=["']?password/i.test(peek?.body ?? "") && /log ?in|sign ?in|anmeld|sso|authenti/i.test(title));
    // a forward to another domain is listed under the company's own address, which vouches for it
    const url = own(final) || portalName(final.hostname, final.pathname) ? r.url : `https://${host}/`;
    const why = `sub-domain ${host} answers` + (final.hostname !== host ? `, forwards to ${final.hostname}` : "") + (gated ? ", but asks for a login" : "");
    add({ url, kind, title: title || host, why, score: Math.round(scoreOf(kind, 1, "subdomain", new URL(url)) * (gated ? 0.9 : 1) * 100) / 100, gated, measurable: !gated }, "subdomain");
    if (gated) notes.push(`${host} exists but asks for a login. Export the guideline as a PDF and upload it instead.`);
  });

  // 4. The sitemap: at most 3 files and 2 MB, and only hub pages are kept (one per first two path segments).
  const boring = (s: string) => (/news|post|blog|article|product|job|video|image|tag|categor|press-?release|pressemitteilung/i.test(s) ? 1 : 0) - (/page|static|main|general|content/i.test(s) ? 1 : 0);
  const ownMaps = (list: string[]) => list.filter((s) => { const u = publicUrl(s); return !!u && own(u); }).sort((a, b) => boring(a) - boring(b));
  const queue = robots.sitemaps.length ? ownMaps(robots.sitemaps) : robotsAllows(robots, "/sitemap.xml") ? [`${home.origin}/sitemap.xml`] : [];
  const locs: string[] = [];
  for (let files = 0, bytes = 0; queue.length && files < 3 && bytes < 2_000_000; ) {
    const next = queue.shift()!;
    if (/\.gz(\?|$)/i.test(next)) continue;
    files++;
    const r = await request(ctx, next, "text", 2_000_000 - bytes);
    if (!r || r.status !== 200) continue;
    bytes += r.body.length;
    const listed = [...r.body.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
    if (/<sitemapindex/i.test(r.body)) queue.unshift(...ownMaps(listed));
    else locs.push(...listed);
  }
  const hubsSeen = new Set<string>();
  for (const loc of locs) {
    const u = publicUrl(loc);
    const hit = u && own(u) && !isHome(u) && !NOT_A_PAGE.test(u.pathname) && !/\.pdf$/i.test(u.pathname) && robotsAllows(robots, u.pathname) ? classify("", u) : null;
    const hub = u ? u.hostname + "/" + u.pathname.split("/").filter(Boolean).slice(0, 2).join("/") : "";
    if (!u || !hit || hubsSeen.has(hub)) continue;
    hubsSeen.add(hub);
    add({ url: u.toString(), kind: hit.kind, title: titleFromPath(u), why: "named in the sitemap", score: scoreOf(hit.kind, hit.weight, "sitemap", u), gated: false, measurable: true }, "sitemap");
  }

  // 5. Well-known paths, only where a wrong address really gets a 404 and only for kinds still missing.
  if (!control) notes.push("The site did not answer a plain request in time, so address guesses were skipped.");
  else if (control.status < 400) notes.push("The site answers 200 for any address, so path guesses were ignored.");
  else if (control.status !== 404 && control.status !== 410) notes.push(`The site refuses automated requests (status ${control.status}), so path guesses were skipped.`);
  else if (!robotsAllows(robots, "/")) notes.push("robots.txt asks automated readers to stay out, so no addresses were guessed.");
  else {
    const have = new Set([...found.values()].filter((c) => c.score >= 0.5).map((c) => c.kind));
    const guesses = PATH_GUESSES.map((p) => new URL(p, home.origin)).filter((u) => robotsAllows(robots, u.pathname) && !found.has(normaliseUrl(u)) && !have.has(classify("", u)?.kind ?? "other")).slice(0, 10);
    await pool(guesses, robots.delay ? 1 : 4, async (guess) => {
      if (robots.delay) await new Promise((r) => setTimeout(r, Math.min(robots.delay, 2) * 1000));
      const r = await request(ctx, guess.toString(), "head");
      const hit = classify("", guess);
      if (!r || !hit || r.status !== 200 || looksLikeControl(r, control)) return;
      const final = new URL(r.url);
      if ((!own(final) && !portalName(final.hostname, final.pathname)) || isHome(final)) return;
      add({ url: r.url, kind: hit.kind, title: titleFromPath(guess), why: `the address ${guess.pathname} answers`, score: scoreOf(hit.kind, hit.weight, "path", guess), gated: false, measurable: true }, "path");
    });
  }

  if (ctx.exhausted) notes.push(`The request budget (${ctx.max}) ran out before every guess was checked.`);
  const sources = rank([...found].map(([key, c]) => ({ ...c, score: Math.min(1, Math.round((c.score + (routes.get(key)!.size > 1 ? 0.03 : 0)) * 100) / 100) })));
  const guides = sources.filter((s) => /^(brand-guide|design-system|hosted-portal)$/.test(s.kind) && s.score >= 0.6);
  if (!guides.some((s) => s.measurable || s.gated)) // a gated portal already has its own note
    notes.push("No public brand guideline was found. If you have one as a PDF, upload it.");
  return { domain, sources, notes, requests: ctx.used };
}
