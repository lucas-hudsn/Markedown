// Measuring a web page (a brand portal, a homepage) with a headless Chrome on this machine.
// The page is loaded once; a script inside it reads the computed font, size and colour of every
// piece of visible text, the background colours with their area, and the hex codes the page states
// in writing. The result has the same shape as a PDF measurement, so both go through one pipeline.
// No model is involved: code measures. The page is untrusted: nothing it says is executed or obeyed.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { findDeclared, roleHints, type Declared, type Line, type Measurement } from "./measure";

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH ?? "",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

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
};

export async function measureUrl(input: string): Promise<{ measurement: Measurement; pngs: Uint8Array[]; title: string; url: string }> {
  const url = checkPublicUrl(input);
  const chrome = CHROME_CANDIDATES.find((p) => p && existsSync(p));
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
      `--window-size=${VIEW.width},${VIEW.height}`,
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  try {
    const cdp = await connect(proc);
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const page = (method: string, params: Record<string, unknown> = {}) => cdp.send(method, params, sessionId);

    await page("Page.enable");
    await page("Emulation.setDeviceMetricsOverride", { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false });
    const loaded = cdp.waitFor("Page.loadEventFired", sessionId, 25_000);
    const nav = await page("Page.navigate", { url: url.toString() });
    if (nav.errorText) throw new Error(`The page did not load (${nav.errorText}).`);
    await loaded.catch(() => {}); // a slow page is still measured after the timeout
    await sleep(1200);
    // scroll through once so lazy sections render, then back to the top
    await page("Runtime.evaluate", { expression: SCROLL_SCRIPT, awaitPromise: true });
    await sleep(500);

    const result = await page("Runtime.evaluate", { expression: COLLECT_SCRIPT, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error("The page could not be measured.");
    const c = result.result.value as Collected;
    if (!c?.runs?.length) throw new Error("The page has no readable text.");

    const shot = await page("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: VIEW.width, height: Math.min(c.height, 1800), scale: 0.5 },
    });
    await cdp.send("Browser.close").catch(() => {});

    return { measurement: toMeasurement(c), pngs: [new Uint8Array(Buffer.from(shot.data, "base64"))], title: c.title, url: c.url };
  } finally {
    proc.kill("SIGKILL");
    await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  }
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
  };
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
  }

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
