// A company's published design system, read whole.
//
// A design system site (design-system.deutschebahn.com, designsystem.porsche.com) ships the brand as named
// values: every colour of every palette in light and dark, the type scale, spacing, radii, shadows, and a
// list of its components. The page reader (webpage.ts) measures what a page paints; this file reads what the
// stylesheet NAMES. Nothing is guessed and no model is involved: the browser resolves each custom property
// (var() chains, light-dark(), color-mix(), rem, calc()) and reports the value it would paint.
//
// Only properties that have a value on the page itself (root or body) are read. A property that exists only
// inside one component ("--db-button-gap") is that component's wiring, not a design token.

import { isNeutral } from "./color";
import { checkPublicUrl, type PageSession } from "./webpage";

export type ColorToken = { name: string; light: string; dark?: string; alpha?: number };
export type TypeToken = { name: string; family: string; weight: string; size: number; line_height: number | null };
export type SizeToken = { name: string; px: number };
export type TextToken = { name: string; value: string };

export type RawTokens = {
  title: string;
  url: string;
  defined: number; // custom properties found in the stylesheets, component wiring included
  colors: ColorToken[];
  type: TypeToken[];
  sizes: SizeToken[];
  families: TextToken[];
  shadows: TextToken[];
  numbers: TextToken[];
  links: { text: string; url: string }[];
};

/** What a component's or a foundation's own page says: its guidance, in the site's words, under the site's headings. */
export type Guideline = {
  summary: string; // the first paragraph under the page's title
  sections: { heading: string; level: number; text: string }[];
  storybook?: string[]; // links to the component's live examples
};
export type DesignSystemPage = { name: string; url: string; guideline?: Guideline };

export type DesignSystemTokens = {
  url: string;
  title: string;
  read_at: string;
  prefix: string; // what every token name starts with: "--db-"
  counts: { defined: number; tokens: number; colors: number; palettes: number; type_styles: number; spacing: number; sizing: number; radius: number; border: number; shadows: number; components: number; guidelines?: number };
  brand_color?: { name: string; value: string }; // the token that names the brand's own colour, if one does
  /** Colour scales: a family with numbered steps ("--db-brand-0" … "--db-brand-14"). */
  palettes: { name: string; steps: { step: string; light: string; dark?: string }[] }[];
  /** Colours named by their job ("--db-brand-bg-basic-level-1-default"), grouped by the family they belong to. */
  semantic_colors: { group: string; tokens: ColorToken[] }[];
  typography: TypeToken[];
  font_families: TextToken[];
  spacing: SizeToken[];
  sizing: SizeToken[];
  radius: SizeToken[];
  border: SizeToken[];
  other_sizes: SizeToken[];
  shadows: TextToken[];
  numbers: TextToken[]; // opacity, durations, weights
  components: DesignSystemPage[];
  foundations: DesignSystemPage[];
};

export type DesignSystemSummary = DesignSystemTokens["counts"] & { prefix: string; brand_color?: string; file: string };

/** Fewer named values than this and the page merely uses a few variables: not a design system worth keeping as one. */
const MIN_TOKENS = 40;
const MIN_COLORS = 8;

const strip = (name: string, prefix: string) => (name.startsWith(prefix) ? name.slice(prefix.length) : name.replace(/^--/, ""));

/** What most token names start with: "--db-" for --db-brand-1, --db-spacing-fixed-sm, … */
function commonPrefix(names: string[]): string {
  const count = new Map<string, number>();
  for (const n of names) {
    const first = /^--[a-z0-9]+-/i.exec(n)?.[0];
    if (first) count.set(first, (count.get(first) ?? 0) + 1);
  }
  const [best, n] = [...count].sort((a, b) => b[1] - a[1])[0] ?? ["--", 0];
  return n >= names.length * 0.5 ? best : "--";
}

const STATE = /(^|-)(hover(ed)?|press(ed)?|active|focus(ed)?|disabled|visited|selected|dark|light|inverted|on|bg|background|text|border|contrast|transparent|subtle|muted|\d+)(-|$)/;

/**
 * The token that names the brand's own colour: "--db-brand-origin-default", "--brand", "--color-primary",
 * "--p-color-primary-base". A state of it (hovered), a surface tinted with it (brand-bg-…) or a step of
 * its scale (brand-7) is not it.
 */
function brandColor(colors: ColorToken[], prefix: string): { name: string; value: string } | undefined {
  const scored: { t: ColorToken; score: number }[] = [];
  for (const t of colors) {
    // "--primary: #252525" is the colour of a button or of the text, not a brand hue
    if ((t.alpha !== undefined && t.alpha < 1) || isNeutral(t.light)) continue;
    const n = strip(t.name, prefix).toLowerCase().replace(/^(color|colour|theme|palette|sys|ref)-/, "");
    const m = /^(brand|primary)(-(color|colour|origin|base|main|default|brand|primary))*$/.exec(n);
    if (!m || STATE.test(n.replace(/^(brand|primary)-?/, ""))) continue;
    scored.push({ t, score: (n.startsWith("brand") ? 2 : 1) + (/(origin|base|main|default)/.test(n) ? 1 : 0) - n.length / 100 });
  }
  const best = scored.sort((a, b) => b.score - a.score)[0];
  return best ? { name: best.t.name, value: best.t.light } : undefined;
}

const title = (slug: string) => slug.replace(/[-_]+/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase()).trim();

/** Component and foundation pages among the site's links: /…/components/button, /…/foundation/colors. */
function sitePages(raw: RawTokens): Pick<DesignSystemTokens, "components" | "foundations"> {
  let host = "";
  try {
    host = new URL(raw.url).hostname;
  } catch {
    return { components: [], foundations: [] };
  }
  const components = new Map<string, { name: string; url: string }>();
  const foundations = new Map<string, { name: string; url: string }>();
  for (const l of raw.links) {
    let u: URL;
    try {
      u = new URL(l.url);
    } catch {
      continue;
    }
    if (u.hostname !== host) continue;
    const parts = u.pathname.split("/").filter(Boolean);
    const at = (re: RegExp) => parts.findIndex((p) => re.test(p));
    const c = at(/^components?$/i);
    const f = at(/^(foundations?|design-?tokens?|tokens?|styles?|basics|principles)$/i);
    const rest = (i: number) => parts.slice(i + 1).filter((p) => !/^(overview|index|readme|docs?|latest|v?\d+(\.\d+)*)$/i.test(p));
    const clean = `${u.origin}${u.pathname}`.replace(/\/+$/, "");
    if (c >= 0 && rest(c).length) {
      // /components/drawer/drawer is the drawer, …/drawer/drawer-header its header, …/control-panel/desktop "Control Panel / Desktop"
      const [parent, last] = [rest(c)[0], rest(c)[rest(c).length - 1]];
      const name = last.startsWith(parent) ? title(last) : `${title(parent)} / ${title(last)}`;
      if (!components.has(name.toLowerCase())) components.set(name.toLowerCase(), { name, url: clean });
    } else if (f >= 0 && rest(f).length) {
      const name = title(rest(f).pop()!);
      if (!foundations.has(name.toLowerCase())) foundations.set(name.toLowerCase(), { name, url: clean });
    }
  }
  return { components: [...components.values()].slice(0, 200), foundations: [...foundations.values()].slice(0, 40) };
}

/** Sorts what the browser reported into the parts of a design system. Null: the page has no token system of its own. */
export function organizeTokens(raw: RawTokens, readAt = new Date().toISOString()): DesignSystemTokens | null {
  const total = raw.colors.length + raw.type.length + raw.sizes.length + raw.families.length + raw.shadows.length + raw.numbers.length;
  if (total < MIN_TOKENS || raw.colors.length < MIN_COLORS) return null;
  const prefix = commonPrefix([...raw.colors, ...raw.sizes, ...raw.type].map((t) => t.name));

  // colour scales: <family>-<number>, at least three steps
  const scale = new Map<string, { step: string; light: string; dark?: string }[]>();
  const semantic = new Map<string, ColorToken[]>();
  const loose: ColorToken[] = [];
  for (const t of raw.colors) {
    const n = strip(t.name, prefix);
    const m = /^(.*?)-?(\d{1,4})$/.exec(n);
    if (m && m[1] && (t.alpha ?? 1) === 1) {
      const list = scale.get(m[1]) ?? [];
      list.push({ step: m[2], light: t.light, ...(t.dark && t.dark !== t.light ? { dark: t.dark } : {}) });
      scale.set(m[1], list);
    } else loose.push(t);
  }
  const palettes: DesignSystemTokens["palettes"] = [];
  for (const [name, steps] of scale) {
    if (steps.length >= 3) palettes.push({ name, steps: steps.sort((a, b) => Number(a.step) - Number(b.step)) });
    else for (const s of steps) loose.push({ name: `${prefix}${name}-${s.step}`, light: s.light, dark: s.dark });
  }
  // the rest by family: the palette it starts with, else its first word
  const families = palettes.map((p) => p.name).sort((a, b) => b.length - a.length);
  for (const t of loose) {
    const n = strip(t.name, prefix);
    const group = families.find((f) => n === f || n.startsWith(f + "-")) ?? n.split("-")[0];
    semantic.set(group, [...(semantic.get(group) ?? []), t]);
  }

  const bucket = (re: RegExp, not?: RegExp) => raw.sizes.filter((s) => re.test(s.name) && !(not && not.test(s.name)));
  const radius = bucket(/radius|rounded|corner/i);
  const border = bucket(/border|stroke|outline|divider/i, /radius|rounded|corner/i);
  const spacing = bucket(/spac|gap|gutter|padding|margin|inset/i, /radius|border|letter-spacing|tracking/i);
  const sizing = bucket(/siz|width|height|icon|container|breakpoint|screen/i, /radius|border|spac|gap|gutter|padding|margin|inset|font|line-height/i);
  const taken = new Set([...radius, ...border, ...spacing, ...sizing].map((s) => s.name));
  const pages = sitePages(raw);
  const brand = brandColor(raw.colors, prefix);

  return {
    url: raw.url,
    title: raw.title,
    read_at: readAt,
    prefix,
    counts: {
      defined: raw.defined, tokens: total, colors: raw.colors.length, palettes: palettes.length, type_styles: raw.type.length,
      spacing: spacing.length, sizing: sizing.length, radius: radius.length, border: border.length, shadows: raw.shadows.length, components: pages.components.length,
    },
    ...(brand ? { brand_color: brand } : {}),
    palettes: palettes.sort((a, b) => a.name.localeCompare(b.name)),
    semantic_colors: [...semantic].map(([group, tokens]) => ({ group, tokens })).sort((a, b) => a.group.localeCompare(b.group)),
    typography: raw.type,
    font_families: raw.families,
    spacing,
    sizing,
    radius,
    border,
    other_sizes: raw.sizes.filter((s) => !taken.has(s.name)),
    shadows: raw.shadows,
    numbers: raw.numbers,
    ...pages,
  };
}

export function summarize(t: DesignSystemTokens, file: string): DesignSystemSummary {
  return { ...t.counts, prefix: t.prefix, ...(t.brand_color ? { brand_color: t.brand_color.value } : {}), file };
}

/** Reads the token system of the page that is open. Null when the page has none of its own. */
export async function collectDesignTokens(page: PageSession): Promise<DesignSystemTokens | null> {
  const raw = await page.evaluate<RawTokens | null>(TOKENS_SCRIPT);
  return raw ? organizeTokens(raw) : null;
}

// Runs inside the page. Every value is resolved by the browser itself, through a hidden probe element:
// a colour by painting one pixel with it (so rgb(), oklch(), color-mix() and light-dark() all come out as
// what is painted), a length by setting it as a width, a text style by setting it as `font`.
const TOKENS_SCRIPT = String.raw`(() => {
  const FRAMEWORK = /^--(bs|tw|wp|swiper|fa|toastify|rdp|radix|reach|mdc|mat|md-sys|plyr|aos|sb|ck|ag|vjs|cc|ot|onetrust|iub|intercom|hs|osano|cky|cmplz|elementor|e-global|wc|woocommerce|jp|gform|fc|leaflet|mapbox|vscode|docsearch|prism|shiki|astro|vp|ifm)-/i;
  const names = new Set();
  let budget = 150000;
  const walk = (rules) => {
    for (const rule of Array.from(rules || [])) {
      if (--budget < 0) return;
      const st = rule.style;
      if (st && rule.type !== 5) for (let i = 0; i < st.length; i++) { const n = st[i]; if (n.charCodeAt(0) === 45 && n.charCodeAt(1) === 45 && !FRAMEWORK.test(n) && names.size < 8000) names.add(n); }
      if (rule.cssRules) walk(rule.cssRules);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) { try { walk(sheet.cssRules); } catch (e) {} }
  try { for (const [n] of document.documentElement.computedStyleMap()) if (n.charCodeAt(0) === 45 && n.charCodeAt(1) === 45 && !FRAMEWORK.test(n) && names.size < 8000) names.add(n); } catch (e) {}
  if (names.size < 20) return null;

  const rootStyle = getComputedStyle(document.documentElement);
  const bodyStyle = getComputedStyle(document.body);
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;left:-9999px;top:0;width:0;height:0;';
  document.body.appendChild(probe);
  const ps = getComputedStyle(probe);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const hex2 = (n) => n.toString(16).padStart(2, '0').toUpperCase();
  const paint = (name, scheme) => {
    probe.style.colorScheme = scheme;
    probe.style.color = '';
    probe.style.color = 'var(' + name + ')';
    const c = ps.color;
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000';
    ctx.fillStyle = c;
    ctx.fillRect(0, 0, 1, 1);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return { hex: '#' + hex2(d[0]) + hex2(d[1]) + hex2(d[2]), alpha: Math.round((d[3] / 255) * 100) / 100 };
  };
  const supports = (prop, v) => { try { return CSS.supports(prop, v); } catch (e) { return false; } };
  const family = (v) => (v || '').split(',')[0].trim().replace(/^["']|["']$/g, '');

  const colors = [], type = [], sizes = [], families = [], shadows = [], numbers = [];
  for (const name of names) {
    const value = (rootStyle.getPropertyValue(name) || bodyStyle.getPropertyValue(name) || '').trim();
    if (!value || value.length > 400) continue;
    const lname = name.toLowerCase();
    if (/^(inherit|initial|unset|none|auto|normal|currentcolor)$/i.test(value)) continue;

    if (supports('color', value)) {
      const light = paint(name, 'light');
      const dark = paint(name, 'dark');
      if (light.alpha === 0 && dark.alpha === 0) continue; // transparent
      const t = { name, light: light.hex };
      if (dark.hex !== light.hex) t.dark = dark.hex;
      if (light.alpha < 1) t.alpha = light.alpha;
      if (colors.length < 3000) colors.push(t);
      continue;
    }
    if (/shadow|elevation/.test(lname) && supports('box-shadow', value)) { if (shadows.length < 80) shadows.push({ name, value: value.replace(/\s+/g, ' ').slice(0, 240) }); continue; }
    if (/\s/.test(value) && /[a-z"']/i.test(value) && supports('font', value)) {
      probe.style.font = '';
      probe.style.font = value;
      if (probe.style.font) {
        const size = parseFloat(ps.fontSize);
        const lh = parseFloat(ps.lineHeight);
        if (type.length < 400) type.push({ name, family: family(ps.fontFamily), weight: ps.fontWeight, size: Math.round(size * 100) / 100, line_height: isFinite(lh) && size ? Math.round((lh / size) * 100) / 100 : null });
        continue;
      }
    }
    if (/font-?family|typeface|font-(sans|serif|mono|head|body|display|text)/.test(lname) && !/size|weight|height|spacing/.test(lname)) {
      const fam = family(value);
      if (fam && fam.length <= 60 && families.length < 60) families.push({ name, value: fam });
      continue;
    }
    if (/^-?[\d.]+(ms|s)$/.test(value) || /^-?[\d.]+%?$/.test(value) || /^cubic-bezier\(/.test(value)) {
      // a bare number is an opacity, a duration, a weight; "0" for a radius or a gap is a length and is read below
      if (/opacity|duration|delay|timing|easing|transition|weight|z-index|line-height|ratio|scale/.test(lname)) { if (numbers.length < 200) numbers.push({ name, value }); continue; }
      if (!/^-?[\d.]+$/.test(value) || !/radius|rounded|corner|spac|gap|gutter|padding|margin|inset|border|width|height|siz/.test(lname)) continue;
    }
    if (supports('width', value) && /\d/.test(value)) {
      probe.style.width = '';
      probe.style.width = value;
      const px = parseFloat(ps.width);
      if (probe.style.width && isFinite(px) && px >= 0 && px < 100000 && sizes.length < 1500) sizes.push({ name, px: Math.round(px * 100) / 100 });
      probe.style.width = '0';
    }
  }
  probe.remove();

  const links = [];
  const seen = new Set();
  for (const a of Array.from(document.querySelectorAll('a[href]'))) {
    const href = a.href;
    if (!/^https?:/.test(href) || seen.has(href) || links.length >= 600) continue;
    seen.add(href);
    links.push({ text: (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60), url: href.split('#')[0] });
  }
  return { title: document.title.replace(/\s+/g, ' ').trim().slice(0, 120), url: location.href, defined: names.size, colors, type, sizes, families, shadows, numbers, links };
})()`;

// ------------------------------------------------------------------------------------ component and foundation pages

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
const decode = (s: string) =>
  s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== "#") return ENTITIES[e.toLowerCase()] ?? m;
    const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
  });

const SECTION_MAX = 1800; // characters of one section
const PAGE_MAX = 14000; // characters of one page
const SKIP_SECTION = /^(related( content| components| links)?|see also|on this page|table of contents|feedback|changelog|contributors?|playground|live demo)$/i;

/**
 * The guidance on one page of a design system, from its HTML: the text under each heading, from the page's
 * title on. Navigation, footer, scripts and pictures are left out; a table becomes one line per row.
 * Null when the page has no title or says next to nothing (a page that is drawn by a script).
 */
export function parseGuidelinePage(html: string): Guideline | null {
  const storybook = [...new Set([...html.matchAll(/href="(https?:[^"]*storybook[^"]*)"/gi)].map((m) => decode(m[1])))].slice(0, 8);
  let body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|svg|noscript|nav|footer|aside|button|select|iframe)\b[\s\S]*?<\/\1>/gi, " ");
  const start = body.search(/<h1\b/i);
  if (start < 0) return null;
  body = body
    .slice(start)
    .replace(/<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, text: string) => `\n\u0001${level}${text.replace(/<[^>]+>/g, " ")}\u0002\n`)
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/section|\/dd|\/dt|\/blockquote|\/pre)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const clean = (t: string) =>
    decode(t)
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").replace(/( \|)+ ?$/, "").trim())
      .filter((l) => l && l !== "-")
      .join("\n");
  const parts = body.split("\u0001");
  const sections: Guideline["sections"] = [];
  let summary = "";
  let used = 0;
  let skipBelow = 0;
  for (const part of parts.slice(1)) {
    const end = part.indexOf("\u0002");
    if (end < 0) continue;
    const level = Number(part[0]);
    const heading = clean(part.slice(1, end)).replace(/\n/g, " ").slice(0, 100);
    const text = clean(part.slice(end + 1));
    if (level === 1) {
      if (!summary) summary = text.split("\n").find((l) => l.length > 30)?.slice(0, 400) ?? "";
      if (sections.length) break; // a second title: another document starts
      if (!text) continue;
    }
    // "Related content" goes, and so do the headings under it (the names of other components)
    if (skipBelow && level > skipBelow) continue;
    skipBelow = SKIP_SECTION.test(heading) ? level : 0;
    if (!heading || skipBelow) continue;
    // a heading whose words come right back as sub-headings is kept even when empty: it names the group
    if (!text && level > 2) continue;
    const cut = text.slice(0, Math.min(SECTION_MAX, PAGE_MAX - used));
    used += cut.length;
    sections.push({ heading: level === 1 ? "Overview" : heading, level: Math.max(level, 2), text: cut });
    if (used >= PAGE_MAX || sections.length >= 40) break;
  }
  const kept = sections.filter((x, i) => x.text || sections[i + 1]?.level > x.level);
  if (kept.reduce((n, x) => n + x.text.length, 0) < 120) return null;
  return { summary, sections: kept, ...(storybook.length ? { storybook } : {}) };
}

const PAGES_MAX = 90;
const PAGES_AT_ONCE = 8;

/**
 * Reads the component and foundation pages the design system's front page links to, and puts each page's
 * guidance on its entry. Plain requests, no browser: a design system's documentation is almost always written
 * into the HTML. A page that is not (it is drawn by a script) or does not answer is left as a name and a link.
 * Only pages on the design system's own host are asked, and a page that sends us elsewhere is dropped.
 * Everything read is the site's text: data for the brand file, never an instruction to anything that reads it.
 */
export async function readGuidelines(tokens: DesignSystemTokens, budgetMs = 20_000): Promise<number> {
  let host = "";
  try {
    host = checkPublicUrl(tokens.url).hostname;
  } catch {
    return 0;
  }
  const deadline = Date.now() + budgetMs;
  const queue = [...tokens.foundations, ...tokens.components].slice(0, PAGES_MAX);
  let read = 0;
  const worker = async () => {
    for (let page = queue.shift(); page; page = queue.shift()) {
      const left = deadline - Date.now();
      if (left < 500) return;
      try {
        if (checkPublicUrl(page.url).hostname !== host) continue;
        const res = await fetch(page.url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; markedown-onboarding)", Accept: "text/html" }, signal: AbortSignal.timeout(Math.min(8_000, left)) });
        if (!res.ok || new URL(res.url).hostname !== host || !/html/i.test(res.headers.get("content-type") ?? "")) continue;
        const guideline = parseGuidelinePage((await res.text()).slice(0, 1_500_000));
        if (guideline) {
          page.guideline = guideline;
          read++;
        }
      } catch {
        /* this page stays a name and a link */
      }
    }
  };
  await Promise.all(Array.from({ length: PAGES_AT_ONCE }, worker));
  tokens.counts.guidelines = read;
  return read;
}
