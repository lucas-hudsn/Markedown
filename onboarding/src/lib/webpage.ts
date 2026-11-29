// Measuring a web page (a brand portal, a homepage) with a headless Chrome on this machine.
// The page is loaded once; a script inside it reads the computed font, size and colour of every
// piece of visible text, the background colours with their area, and the hex codes the page states
// in writing. The result has the same shape as a PDF measurement, so both go through one pipeline.
// No model is involved: code measures. The page is untrusted: nothing it says is executed or obeyed.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { deltaE00, isNeutral } from "./color";
import { collectDesignTokens, type DesignSystemTokens } from "./design-tokens";
import { webLogoCandidates, type LogoCandidate } from "./logo";
import { findDeclared, flatColorsOfPicture, roleHints, type CssFacts, type Declared, type Line, type Measurement, type PixelColor } from "./measure";

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH ?? "",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

function findChromeBinary(): string | undefined {
  const direct = [process.env.CHROME_PATH ?? "", ...CHROME_CANDIDATES].find((p) => p && existsSync(p));
  if (direct) return direct;
  // Auto-discover Playwright-cached Chromium on macOS / Linux so live site capture works out of the box.
  const cacheDirs = [
    path.join(os.homedir(), "Library", "Caches", "ms-playwright"),
    path.join(os.homedir(), ".cache", "ms-playwright"),
  ];
  for (const dir of cacheDirs) {
    if (!existsSync(/*turbopackIgnore: true*/ dir)) continue;
    try {
      const entries = readdirSync(/*turbopackIgnore: true*/ dir).filter((e) => /^chromium/i.test(e)).sort().reverse();
      for (const entry of entries) {
        const sub = path.join(dir, entry);
        const candidates = [
          path.join(sub, "chrome-headless-shell-mac-arm64", "chrome-headless-shell"),
          path.join(sub, "chrome-headless-shell-mac-x64", "chrome-headless-shell"),
          path.join(sub, "chrome-headless-shell-linux64", "chrome-headless-shell"),
          path.join(sub, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
          path.join(sub, "chrome-linux", "chrome"),
        ];
        const hit = candidates.find((p) => existsSync(p));
        if (hit) return hit;
      }
    } catch {
      // Ignore unreadable cache dirs.
    }
  }
  return undefined;
}

const VIEW = { width: 1440, height: 900 };

/** Only public http(s) pages: this server fetches whatever URL a user types. */
export function checkPublicUrl(input: string): URL {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`);
  } catch {
    throw new Error("That is not a web address.");
  }
  const host = url.hostname.toLowerCase();
  const isPrivate =
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host.includes(":") || // IPv6 literal
    !host.includes(".");
  if (!/^https?:$/.test(url.protocol) || isPrivate) throw new Error("Only public http(s) pages can be read.");
  return url;
}

type Collected = {
  title: string;
  url: string;
  width: number;
  height: number;
  runs: { family: string; style: string; size: number; color: string; chars: number; sample: string }[];
  fills: { color: string; area: number; thin: boolean; background: boolean }[];
  declared: { value: string; label: string; section: string }[];
  lines: { text: string; bbox: number[] }[];
  headline: string;
  text: string;
  social?: string[]; // links to instagram.com found on the page, those in the header, footer and navigation first
  css?: {
    vars: { name: string; scope: "root" | "dark"; kind: "color" | "radius" | "font"; value: string }[];
    fonts: { family: string; weights: string[] }[];
    buttons: { fill: string | null; text: string | null; border: string | null; radius: number; pill: boolean; count: number }[];
    radii: { radius: number; pill: boolean; count: number }[];
    theme_color: string | null;
  };
};

/** What a script running inside the opened page can be asked for. */
export type PageSession = {
  /** Evaluate an expression in the page and return its value (JSON-serialisable). Throws if the script throws. */
  evaluate: <T = unknown>(expression: string) => Promise<T>;
  /** Send a raw DevTools-protocol command to the page. */
  send: (method: string, params?: Record<string, unknown>) => Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  url: URL;
};

/**
 * Opens one public page in a headless Chrome, scrolls through it once so lazy sections render,
 * hands the page to `fn`, and closes Chrome again whatever happens.
 */
export async function openPage<T>(input: string, fn: (page: PageSession) => Promise<T>): Promise<T> {
  const url = checkPublicUrl(input);
  const chrome = findChromeBinary();
  if (!chrome) throw new Error("No Chrome found on this machine. Set CHROME_PATH to read web pages.");

  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "markedown-chrome-"));
  const proc = spawn(
    chrome,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--mute-audio",
      "--hide-scrollbars",
      "--disable-extensions",
      ...(process.env.CHROME_NO_SANDBOX === "1" ? ["--no-sandbox", "--disable-dev-shm-usage"] : []),
      `--window-size=${VIEW.width},${VIEW.height}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  try {
    const cdp = await connect(proc);
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const send = (method: string, params: Record<string, unknown> = {}) => cdp.send(method, params, sessionId);

    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });
    const loaded = cdp.waitFor("Page.loadEventFired", sessionId, 25_000);
    loaded.catch(() => {}); // if navigation fails below, nobody waits for this any more: its timeout must not go unhandled
    const nav = await send("Page.navigate", { url: url.toString() });
    if (nav.errorText) throw new Error(`The page did not load (${nav.errorText}).`);
    await loaded.catch(() => {}); // a slow page is still measured after the timeout
    await sleep(1200);
    // scroll through once so lazy sections render, then back to the top
    await send("Runtime.evaluate", { expression: SCROLL_SCRIPT, awaitPromise: true });
    await sleep(500);

    const evaluate = async <V,>(expression: string): Promise<V> => {
      const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) {
        const d = result.exceptionDetails;
        console.error("[webpage] script failed:", d.exception?.description ?? d.text, `(line ${d.lineNumber}, column ${d.columnNumber})`);
        throw new Error("A script in the page failed.");
      }
      return result.result.value as V;
    };
    const out = await fn({ evaluate, send, url });
    await cdp.send("Browser.close").catch(() => {});
    return out;
  } finally {
    proc.kill("SIGKILL");
    await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

type MeasuredPage = { measurement: Measurement; pngs: Uint8Array[]; title: string; url: string; logos: LogoCandidate[]; favicon: string | null; tokens?: DesignSystemTokens };

const THIN_PAGE_MAX_CHARS = 200; // a real page says more than this; a gateway error ("no endpoints") says less
const PAGE_ATTEMPTS = 3;

/**
 * Measures one public web page. A server under load sometimes answers with a short error page instead
 * of the real one (brand.zalando.com: a blank page that says "no endpoints", seen 28 Nov). Such a page
 * has almost no text, no pictures and is one screen tall, so it is asked for again, up to three times.
 * If it still comes back like that, it is refused: an error page must not be counted as a source.
 */
export async function measureUrl(input: string): Promise<MeasuredPage> {
  for (let attempt = 1; ; attempt++) {
    const last = attempt >= PAGE_ATTEMPTS;
    try {
      const { thin, ...page } = await measureUrlOnce(input);
      if (!thin) return page;
      if (last) throw new Error(ALMOST_EMPTY);
    } catch (err) {
      if (last || !(err instanceof Error) || err.message !== NO_TEXT) throw err;
    }
    await sleep(2000 * attempt);
  }
}

const NO_TEXT = "The page has no readable text.";
const ALMOST_EMPTY = "The page came back almost empty three times. The site may be busy: try again in a minute.";

async function measureUrlOnce(input: string): Promise<MeasuredPage & { thin: boolean }> {
  return openPage(input, async (page) => {
    const c = await page.evaluate<Collected>(COLLECT_SCRIPT).catch(() => {
      throw new Error("The page could not be measured.");
    });
    if (!c?.runs?.length) throw new Error(NO_TEXT);

    const shot = await page.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: VIEW.width, height: Math.min(c.height, 1800), scale: 0.5 },
    });
    // logo candidates from the same page load; a failure here must not cost the measurement
    const { logos, favicon } = await webLogoCandidates(page).catch(() => ({ logos: [] as LogoCandidate[], favicon: null }));
    const measurement = toMeasurement(c);
    // colours shown only as pictures (a swatch, a specification sheet); a failure here must not cost the measurement
    const pictures = await pictureColors(page, c.height).catch((err) => {
      console.error("[webpage] picture colours failed:", err instanceof Error ? err.message : err);
      return [] as PixelColor[];
    });
    if (pictures.length) measurement.pixels = pictures;
    // the named values of the stylesheet, whole (design-tokens.ts): on a design system site that is the design system
    const tokens = await collectDesignTokens(page).catch((err) => {
      console.error("[webpage] design tokens failed:", err instanceof Error ? err.message : err);
      return null;
    });
    // The token that names the brand's colour ("--db-brand-origin-base") is a name like "--color-primary": the same kind of hint.
    if (tokens?.brand_color && measurement.css && !measurement.css.vars.some((v) => v.kind === "color" && v.role === "primary" && v.scope === "root")) {
      const { name, value } = tokens.brand_color;
      const used = [...measurement.runs.map((r) => r.color), ...measurement.fills.map((f) => f.color)].some((hex) => deltaE00(hex, value) < 2);
      measurement.css.vars.push({ name, scope: "root", kind: "color", value, role: "primary", used });
    }
    const chars = c.runs.reduce((n, r) => n + r.chars, 0);
    const thin = chars < THIN_PAGE_MAX_CHARS && !pictures.length && c.height <= VIEW.height;
    return { measurement, pngs: [new Uint8Array(Buffer.from(shot.data, "base64"))], title: c.title, url: c.url, logos, favicon, thin, ...(tokens ? { tokens } : {}) };
  });
}

const PICTURE_MIN = { width: 300, height: 150 }; // smaller pictures are icons, avatars and logos
const PICTURES_MAX = 12; // the largest ones are looked at
const PICTURE_SHOT_WIDTH = 480; // pixels; flat areas keep their exact colour when a picture is scaled down

/**
 * The clear flat colours in the large pictures of a page. A brand guide often shows its colours as
 * pictures and never writes the values as text; then this is the only place they can be measured.
 * Each picture is taken as a screenshot of its place on the page, so no second request leaves the machine.
 * Whites, greys and blacks are left out: the page's own text and backgrounds already give those.
 * `share` is the colour's part of the whole page.
 */
async function pictureColors(page: PageSession, pageHeight: number): Promise<PixelColor[]> {
  const rects = await page.evaluate<{ x: number; y: number; w: number; h: number }[]>(`(() => {
    const out = [];
    for (const el of document.querySelectorAll('img')) {
      if (!el.complete || !el.naturalWidth) continue;
      const r = el.getBoundingClientRect();
      if (r.width < ${PICTURE_MIN.width} || r.height < ${PICTURE_MIN.height}) continue;
      const s = getComputedStyle(el);
      if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) continue;
      out.push({ x: Math.max(0, r.left + window.scrollX), y: Math.max(0, r.top + window.scrollY), w: r.width, h: r.height });
    }
    return out.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, ${PICTURES_MAX});
  })()`);
  const pageArea = VIEW.width * Math.max(VIEW.height, pageHeight);
  const found = new Map<string, number>();
  for (const r of rects) {
    const width = Math.min(r.w, VIEW.width);
    const shot = await page.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: r.x, y: r.y, width, height: r.h, scale: Math.min(1, PICTURE_SHOT_WIDTH / width) },
    });
    let colors: { color: string; share: number }[] = [];
    try {
      colors = flatColorsOfPicture(new Uint8Array(Buffer.from(shot.data, "base64")));
    } catch (err) {
      console.error("[webpage] one picture could not be read:", err instanceof Error ? err.message : err);
    }
    for (const c of colors) {
      if (isNeutral(c.color)) continue;
      found.set(c.color, (found.get(c.color) ?? 0) + (c.share * width * r.h) / pageArea);
    }
  }
  return [...found]
    .map(([color, share]) => ({ page: 1, color, share: Math.max(0.0001, Math.round(share * 10000) / 10000), role: "fill" as const }))
    .sort((a, b) => b.share - a.share);
}

function toMeasurement(c: Collected): Measurement {
  const sizeChars = new Map<number, number>();
  for (const r of c.runs) sizeChars.set(r.size, (sizeChars.get(r.size) ?? 0) + r.chars);
  const bodySize = [...sizeChars.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 16;
  const families = [...new Set(c.runs.map((r) => r.family))];
  const lines: Line[] = c.lines.map((l) => ({ page: 1, bbox: l.bbox, text: l.text }));

  // Hex codes: the page script already found each one with the name in its card and the section heading above it.
  const colors: Declared[] = [];
  for (const d of c.declared) {
    if (colors.some((x) => x.value === d.value)) continue;
    const hint = roleHints(d.label, "color")[0] ?? roleHints(d.section, "color")[0] ?? "";
    colors.push({ page: 1, kind: "color", value: d.value, label: d.label.slice(0, 60), role_hint: hint });
  }
  return {
    pages: 1,
    page_area: [Math.max(1, c.width * c.height)],
    body_size: bodySize,
    runs: c.runs.map((r) => ({ page: 1, family: r.family, raw_font: r.family, style: r.style, serif: false, size: r.size, color: r.color, chars: r.chars, sample: r.sample })),
    fills: c.fills.map((f) => ({ page: 1, color: f.color, area: f.area, thin: f.thin, background: f.background })),
    declared: [...colors, ...findDeclared(lines, families, { colors: false })],
    text: [c.text],
    unit: "px",
    source: "web",
    headline: c.headline || undefined,
    css: cssFacts(c),
    ...(Array.isArray(c.social) && c.social.length ? { social_links: c.social.filter((l) => typeof l === "string").slice(0, 12) } : {}),
  };
}

/** The role a variable's name points at: "--color-primary" → primary, "--muted-foreground" → text-secondary. */
export function varRole(name: string, kind: "color" | "radius" | "font"): string {
  const n = name.toLowerCase().replace(/^--/, "").replace(/^(color|colour|clr|c|theme|brand|ui|app|site|global|base|font|ff|typography)-(?=.)/, "");
  if (kind === "radius") return /^(radius|rounded|border-radius|radius-(md|base|default|card|box))$/.test(n) ? "radius" : /^(radius-(button|btn)|(button|btn)-radius)$/.test(n) ? "radius-button" : "";
  if (kind === "font") {
    if (/settings|feature|variation/.test(n)) return "";
    if (/(^|-)(mono|monospace|code)(-|$)/.test(n)) return "mono";
    if (/(^|-)(heading|headings|headline|display|title)(-|$)/.test(n)) return "heading";
    if (/(^|-)(accent|serif|alt|secondary)(-|$)/.test(n) && !/sans/.test(n)) return ""; // a second face: its job is not in the name
    if (/(^|-)(body|sans|text|base|primary|default)(-|$)/.test(n) || /^(font|family|font-family)$/.test(n)) return "body";
    return "";
  }
  // a colour that sits ON another one ("--primary-foreground", "--on-primary") names no role of its own
  if (/^(muted-foreground|text-(secondary|muted|subtle|light|2)|foreground-(muted|secondary|subtle)|(secondary|muted|subtle)-text)$/.test(n)) return "text-secondary";
  if (/foreground$|^on-|contrast$|-text$|-fg$/.test(n) && !/^(foreground|text|fg)$/.test(n)) return "";
  if (/^(primary|brand|brand-primary|primary-brand|main|primary-(default|base|500|600)|brand-(default|base|500|600|color))$/.test(n) || name.toLowerCase() === "--brand" || name.toLowerCase() === "--color-brand") return "primary";
  if (/^(secondary|brand-secondary|secondary-(default|base|500))$/.test(n)) return "secondary";
  if (/^(accent|brand-accent|accent-(default|base|500)|highlight)$/.test(n)) return "accent";
  if (/^(background|bg|page|body-bg|bg-(primary|default|base|page|body)|background-(primary|default|base|page))$/.test(n)) return "background";
  if (/^(foreground|text|fg|ink|body-color|text-(primary|default|base|body|main)|foreground-(primary|default))$/.test(n)) return "text";
  if (/^(border|border-(color|default|base|primary)|outline|divider|line|stroke)$/.test(n)) return "border";
  if (/^(surface|card|panel|bg-(secondary|surface|card|elevated|subtle)|background-(secondary|surface|card|elevated)|surface-(1|default|primary))$/.test(n)) return "surface";
  return "";
}

/** Values a CSS framework ships out of the box. A variable that still holds one says nothing about the brand. */
const FRAMEWORK_DEFAULTS = new Set(["#0D6EFD", "#007BFF", "#6C757D", "#6200EE", "#6750A4", "#03DAC6", "#1976D2", "#9C27B0", "#3F51B5", "#F50057"]);

function cssFacts(c: Collected): CssFacts | undefined {
  if (!c.css) return undefined;
  const seen = [...new Set([...c.runs.map((r) => r.color), ...c.fills.map((f) => f.color), ...c.css.buttons.flatMap((b) => [b.fill, b.text, b.border])])].filter((x): x is string => !!x);
  const vars: CssFacts["vars"] = [];
  for (const v of c.css.vars) {
    const role = varRole(v.name, v.kind);
    if (!role) continue;
    if (v.kind === "color") {
      if (FRAMEWORK_DEFAULTS.has(v.value)) continue;
      // a colour variable only counts when the page really paints with it
      const used = v.scope === "root" ? seen.some((hex) => deltaE00(hex, v.value) < 2) : undefined;
      vars.push({ ...v, role, used });
    } else vars.push({ ...v, role });
  }
  return { vars, fonts: c.css.fonts, buttons: c.css.buttons, radii: c.css.radii, theme_color: c.css.theme_color ?? undefined };
}

// ----------------------------------------------------------------------------- scripts that run inside the page

const SCROLL_SCRIPT = `(async () => {
  const h = Math.min(document.documentElement.scrollHeight, 30000);
  for (let y = 0; y < h; y += 700) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); }
  window.scrollTo(0, 0);
  await new Promise((r) => setTimeout(r, 200));
})()`;

const COLLECT_SCRIPT = `(async () => {
  try { await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))]); } catch (e) {}
  const W = Math.max(document.documentElement.clientWidth, 1);
  const H = Math.min(Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, innerHeight), 30000);
  const pageArea = W * H;

  // any CSS colour (rgb, oklch, color-mix ...) to #RRGGBB, through a 1-pixel canvas
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const colorCache = new Map();
  const toHex = (css) => {
    if (!css || css === 'transparent') return null;
    if (colorCache.has(css)) return colorCache.get(css);
    let out = null;
    try {
      cx.clearRect(0, 0, 1, 1);
      cx.fillStyle = '#010203';
      cx.fillStyle = css;
      if (cx.fillStyle !== '#010203') {
        cx.fillRect(0, 0, 1, 1);
        const d = cx.getImageData(0, 0, 1, 1).data;
        if (d[3] >= 128) out = '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();
      }
    } catch (e) {}
    colorCache.set(css, out);
    return out;
  };

  // first real family of a font stack; framework hashes like "__Inter_d65c78" are cleaned up
  const GENERIC = /^(serif|sans-serif|monospace|system-ui|ui-sans-serif|ui-serif|ui-monospace|ui-rounded|cursive|fantasy|emoji|math|inherit|initial|-apple-system|BlinkMacSystemFont)$/i;
  const famCache = new Map();
  const family = (stack) => {
    if (famCache.has(stack)) return famCache.get(stack);
    let out = '';
    for (const raw of stack.split(',')) {
      let f = raw.trim().replace(/^["']|["']$/g, '');
      if (!f || GENERIC.test(f) || /fallback/i.test(f)) continue;
      f = f.replace(/^_+/, '').replace(/_[0-9a-f]{5,8}$/i, '').replace(/_/g, ' ').replace(/\\s+/g, ' ').trim();
      if (f) { out = f; break; }
    }
    if (!out) out = 'System font';
    famCache.set(stack, out);
    return out;
  };
  const visible = (el) => !el.checkVisibility || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });

  const headings = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]'));
  const sectionFor = (el) => {
    let best = '';
    for (const h of headings) {
      if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) best = (h.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 60);
      else break;
    }
    return best;
  };
  const STOP = /^(hex|rgb|rgba|cmyk|hsl|oklch|pantone|copy|copied|copy as css)$/i;
  const labelFor = (el) => {
    for (let node = el, i = 0; node && i < 6; node = node.parentElement, i++) {
      const parts = (node.innerText || '').split('\\n').map((s) => s.trim()).filter(Boolean);
      if (parts.length > 14) break;
      const hit = parts.find((s) => /[A-Za-z]{3}/.test(s) && !/#[0-9a-f]{6}/i.test(s) && !STOP.test(s) && !/^[\\d\\s,.%\\/]+$/.test(s) && s.length <= 40);
      if (hit) return hit;
    }
    return '';
  };

  const runs = new Map();
  const lines = [];
  const declared = [];
  let headline = { size: 0, text: '' };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.nodeValue.replace(/\\s+/g, ' ').trim();
    if (!text) continue;
    const el = n.parentElement;
    if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION|TITLE)$/.test(el.tagName) || !visible(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const cs = getComputedStyle(el);
    const size = Math.round(parseFloat(cs.fontSize) * 2) / 2;
    const color = toHex(cs.color);
    if (!(size > 0) || !color) continue;
    const w = parseInt(cs.fontWeight, 10) || 400;
    const style = (w >= 650 ? 'Bold' : w >= 550 ? 'Semibold' : w >= 450 ? 'Medium' : 'Regular') + (cs.fontStyle === 'italic' ? ' Italic' : '');
    const fam = family(cs.fontFamily);
    const key = [fam, style, size, color].join('|');
    let run = runs.get(key);
    if (!run) { run = { family: fam, style, size, color, chars: 0, sample: '' }; runs.set(key, run); }
    run.chars += text.replace(/\\s/g, '').length;
    if (text.length > run.sample.length && text.length <= 64) run.sample = text;
    const top = r.top + scrollY, left = r.left + scrollX;
    if (lines.length < 6000) lines.push({ text: text.slice(0, 240), bbox: [left, top, left + r.width, top + r.height] });
    if (size > headline.size && top < 1500) {
      // the whole heading, not just one of its lines
      const host = el.closest('h1,h2,h3,[role="heading"]') || el;
      const full = (host.innerText || text).replace(/\\s+/g, ' ').trim();
      if (full.length >= 8 && full.length <= 140) headline = { size, text: full };
    }
    const hexes = text.match(/#[0-9a-fA-F]{6}\\b/g);
    if (hexes) {
      const before = text.slice(0, text.indexOf(hexes[0])).replace(/[:\\-–·|]+\\s*$/, '').trim();
      const label = /[A-Za-z]{3}/.test(before) && !STOP.test(before) ? before : labelFor(el);
      const section = sectionFor(el);
      for (const h of hexes) declared.push({ value: h.toUpperCase(), label, section });
    }
  }

  // background colours with their area; an element that only repeats its parent's colour is skipped
  const fills = new Map();
  const radii = new Map();
  let squareBoxes = 0;
  const bgOf = new WeakMap();
  const bg = (el) => { if (!bgOf.has(el)) bgOf.set(el, toHex(getComputedStyle(el).backgroundColor)); return bgOf.get(el); };
  const add = (color, area, thin, background) => {
    const key = color + '|' + (thin ? 't' : background ? 'b' : 'f');
    const f = fills.get(key) || { color, area: 0, thin, background };
    f.area = Math.min(pageArea, f.area + area);
    fills.set(key, f);
  };
  const pageBg = bg(document.body) || bg(document.documentElement) || '#FFFFFF';
  add(pageBg, pageArea, false, true);
  for (const el of document.body.querySelectorAll('*')) {
    const color = bg(el);
    if (!color || (el.parentElement && bg(el.parentElement) === color)) continue;
    const r = el.getBoundingClientRect();
    const w = Math.min(r.width, W), h = Math.min(r.height, H);
    if (w * h < 16 || !visible(el)) continue;
    add(color, w * h, Math.min(w, h) < 2, w * h > pageArea * 0.25);
    // the corner radius of boxes that have a colour of their own: cards, panels, tags, inputs
    if (w >= 24 && h >= 20 && w < W * 0.8) {
      const rad = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
      if (rad > 0) {
        const pill = rad >= Math.min(w, h) / 2 - 0.5;
        const key = pill ? 'pill' : String(Math.round(rad));
        const e = radii.get(key) || { radius: pill ? 9999 : Math.round(rad), pill, count: 0 };
        e.count++;
        radii.set(key, e);
      } else squareBoxes++;
    }
  }

  // ---- what the stylesheet says by name: custom properties on the root, @font-face; and how buttons look
  const rootStyle = getComputedStyle(document.documentElement);
  const FRAMEWORK_VAR = /^--(bs|tw|wp|swiper|fa|toastify|rdp|radix|reach|mdc|mat|md-sys|plyr|aos|sb|ck|ag|vjs|cc|ot|onetrust|iub|intercom|hs|osano|cky|cmplz|elementor|e-global|wc|woocommerce|jp|gform|fc|leaflet|mapbox|vscode|ifm-color-(?!primary))-/i;
  const ROOT_SEL = /(^|,)\\s*(:root|html|body|:host)\\s*(?=,|$)/i;
  const DARK_SEL = /(\\.dark\\b|\\.theme-dark\\b|\\[data-(theme|mode|color-scheme|color-mode|bs-theme)=["']?dark["']?\\])/i;
  const rawVars = new Map();
  const faceMap = new Map();
  let ruleBudget = 80000;
  const walkRules = (rules, dark) => {
    for (const rule of rules) {
      if (--ruleBudget < 0) return;
      if (rule instanceof CSSStyleRule) {
        const sel = rule.selectorText || '';
        const darkSel = DARK_SEL.test(sel) && sel.length < 80;
        if (!ROOT_SEL.test(sel) && !darkSel) continue;
        const st = rule.style;
        for (let i = 0; i < st.length; i++) {
          const name = st[i];
          if (name.charCodeAt(0) !== 45 || name.charCodeAt(1) !== 45 || FRAMEWORK_VAR.test(name)) continue;
          const scope = dark || darkSel ? 'dark' : 'root';
          if (rawVars.size < 3000) rawVars.set(name + '|' + scope, { name, scope, raw: st.getPropertyValue(name).trim().slice(0, 200) });
        }
      } else if (rule instanceof CSSFontFaceRule) {
        const fam = family(rule.style.getPropertyValue('font-family') || '');
        if (fam && fam !== 'System font' && faceMap.size < 80) {
          const set = faceMap.get(fam) || new Set();
          set.add((rule.style.getPropertyValue('font-weight') || '400').trim());
          faceMap.set(fam, set);
        }
      } else if (rule instanceof CSSMediaRule) {
        walkRules(rule.cssRules, dark || /prefers-color-scheme:\\s*dark/i.test(rule.conditionText || ''));
      } else if (rule.cssRules) walkRules(rule.cssRules, dark);
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    try { walkRules(sheet.cssRules, false); } catch (e) {} // a stylesheet from another origin cannot be read
  }
  // variables that reach the root from a stylesheet we could not read
  try {
    for (const [name] of document.documentElement.computedStyleMap()) {
      if (name.charCodeAt(0) === 45 && name.charCodeAt(1) === 45 && !FRAMEWORK_VAR.test(name) && !rawVars.has(name + '|root') && rawVars.size < 3000)
        rawVars.set(name + '|root', { name, scope: 'root', raw: '' });
    }
  } catch (e) {}
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;width:200px;height:200px;';
  document.body.appendChild(probe);
  const asColor = (v) => {
    if (!v || v.length > 120 || /^(inherit|initial|unset|none|currentcolor|transparent)$/i.test(v)) return null;
    if (/^[\\d.]+(deg)?[ ,]+[\\d.]+%[ ,]+[\\d.]+%$/.test(v)) v = 'hsl(' + v + ')';       // "222.2 47.4% 11.2%"
    else if (/^\\d{1,3}[ ,]+\\d{1,3}[ ,]+\\d{1,3}$/.test(v)) v = 'rgb(' + v + ')';        // "15 23 42"
    try { if (!CSS.supports('color', v)) return null; } catch (e) { return null; }
    return toHex(v);
  };
  const vars = [];
  for (const v of rawVars.values()) {
    if (vars.length >= 400) break;
    // on the root the browser has already resolved var() references; a dark set is read as written
    let value = v.scope === 'root' ? rootStyle.getPropertyValue(v.name).trim() : v.raw;
    const ref = /^var\\(\\s*(--[\\w-]+)\\s*\\)$/.exec(value);
    if (ref) value = rootStyle.getPropertyValue(ref[1]).trim();
    if (!value) continue;
    const lname = v.name.toLowerCase();
    if (/radius|rounded/.test(lname)) {
      probe.style.borderTopLeftRadius = '';
      probe.style.borderTopLeftRadius = value;
      const px = parseFloat(getComputedStyle(probe).borderTopLeftRadius);
      if (probe.style.borderTopLeftRadius && px >= 0 && px < 100) vars.push({ name: v.name, scope: v.scope, kind: 'radius', value: (Math.round(px * 10) / 10) + 'px' });
      continue;
    }
    if (/font|typeface/.test(lname) && !/size|weight|height|spacing|feature|variation|smooth|scale|leading|tracking/.test(lname)) {
      const fam = family(value);
      if (fam && fam !== 'System font' && !/^(ui-|SFMono|SF Mono|Menlo|Monaco|Consolas|Liberation|Courier|Arial|Helvetica|Segoe UI|Roboto$|Times|Georgia$)/i.test(fam) && fam.length <= 60) vars.push({ name: v.name, scope: v.scope, kind: 'font', value: fam });
      continue;
    }
    const hex = asColor(value);
    if (hex) vars.push({ name: v.name, scope: v.scope, kind: 'color', value: hex });
  }
  probe.remove();

  const btnAgg = new Map();
  const BTN = 'button, [role="button"], input[type="submit"], input[type="button"], a[class*="btn" i], a[class*="button" i], a[class*="cta" i]';
  for (const el of Array.from(document.querySelectorAll(BTN)).slice(0, 400)) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 48 || r.height < 24 || r.width > 520 || r.height > 96) continue;
    const label = (el.innerText || el.value || '').replace(/\\s+/g, ' ').trim();
    if (!label || label.length > 40) continue;
    const cs = getComputedStyle(el);
    const fill = toHex(cs.backgroundColor);
    const border = parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' ? toHex(cs.borderTopColor) : null;
    if (!fill && !border) continue; // a text link, not a button
    const rad = parseFloat(cs.borderTopLeftRadius) || 0;
    const pill = rad >= r.height / 2 - 0.5;
    const key = [fill, toHex(cs.color), border, pill ? 'pill' : Math.round(rad)].join('|');
    const b = btnAgg.get(key) || { fill, text: toHex(cs.color), border, radius: pill ? 9999 : Math.round(rad), pill, count: 0 };
    b.count++;
    btnAgg.set(key, b);
  }
  if (squareBoxes) radii.set('0', { radius: 0, pill: false, count: squareBoxes });
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  const css = {
    vars,
    fonts: Array.from(faceMap.entries()).map(([family, weights]) => ({ family, weights: Array.from(weights).slice(0, 12) })),
    buttons: Array.from(btnAgg.values()).sort((a, b) => b.count - a.count).slice(0, 12),
    radii: Array.from(radii.values()).sort((a, b) => b.count - a.count).slice(0, 10),
    theme_color: themeMeta ? asColor((themeMeta.getAttribute('content') || '').trim()) : null,
  };

  return {
    title: document.title.slice(0, 160),
    url: location.href,
    width: W,
    height: H,
    runs: Array.from(runs.values()),
    fills: Array.from(fills.values()),
    declared,
    lines,
    headline: headline.text,
    text: (document.body.innerText || '').slice(0, 30000),
    social: (() => {
      // A company links its own profile from the footer or the header; a link in the middle of a page may be
      // anyone's. So those come first. Only the addresses are taken: code outside decides what is a profile.
      const pick = (sel) => Array.from(document.querySelectorAll(sel)).map((a) => a.href).filter((h) => typeof h === 'string' && h.length < 200);
      const edge = pick('footer a[href*="instagram.com/"], header a[href*="instagram.com/"], nav a[href*="instagram.com/"]');
      return Array.from(new Set(edge.concat(pick('a[href*="instagram.com/"]')))).slice(0, 12);
    })(),
    css,
  };
})()`;

// ----------------------------------------------------------------------------- a minimal DevTools-protocol client

type Cdp = {
  send: (method: string, params?: Record<string, unknown>, sessionId?: string) => Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  waitFor: (event: string, sessionId: string, timeoutMs: number) => Promise<void>;
};

function connect(proc: ChildProcess): Promise<Cdp> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error("Chrome did not start in time.")), 15_000);
    proc.once("error", (err) => (clearTimeout(timer), reject(new Error(`Chrome could not be started: ${err.message}`))));
    proc.stderr!.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
      if (!m) return;
      proc.stderr!.removeAllListeners("data");
      const ws = new WebSocket(m[1]);
      let nextId = 1;
      const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
      const waiters: { event: string; sessionId: string; done: () => void }[] = [];
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && pending.has(msg.id)) {
          const p = pending.get(msg.id)!;
          pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message ?? "Chrome reported an error."));
          else p.resolve(msg.result);
          return;
        }
        for (let i = waiters.length - 1; i >= 0; i--)
          if (waiters[i].event === msg.method && waiters[i].sessionId === msg.sessionId) waiters.splice(i, 1)[0].done();
      };
      ws.onerror = () => (clearTimeout(timer), reject(new Error("Could not talk to Chrome.")));
      ws.onopen = () => {
        clearTimeout(timer);
        resolve({
          send: (method, params = {}, sessionId) =>
            new Promise((res, rej) => {
              const id = nextId++;
              pending.set(id, { resolve: res, reject: rej });
              ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
              setTimeout(() => pending.delete(id) && rej(new Error(`Chrome did not answer ${method} in time.`)), 45_000);
            }),
          waitFor: (event, sessionId, timeoutMs) =>
            new Promise<void>((res, rej) => {
              const t = setTimeout(() => rej(new Error(`${event} timed out`)), timeoutMs);
              waiters.push({ event, sessionId, done: () => (clearTimeout(t), res()) });
            }),
        });
      };
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
