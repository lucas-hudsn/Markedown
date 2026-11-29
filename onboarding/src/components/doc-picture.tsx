"use client";

// The picture of a document, drawn from its design system: page size and margins, every block with its own
// typeface, size, weight and colours, the logo the design system names, in the place it names.
//
// Each kind of document is laid out the way that kind of document is: a letter has an address window, a
// reference block and totals on the right; a one-pager has a hero, facts in columns and a call to action;
// a deck is a row of slides. The words are sample words (a made-up customer, made-up prices): what they show
// is where things go and how they are set, not what the company would write.

import { useEffect, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { deltaE00, hexToOklch } from "@/lib/color";
import type { PickTarget } from "@/lib/design-overrides";

/** A value the owner picked by hand in card 6: for which documents, and what stood there before. */
export type DsChosen = { by: string; at: string; scope: "document" | "all"; replaces: { value: string; status: string } };
export type DsColor = { role?: string; token: string | null; value: string; name?: string | null; status?: string; computed?: string; chosen?: DsChosen };
export type DsType = { font: string; size: string; weight: number; line_height: number; source?: string };
export type DsBlock = { id: string; label: string; required: boolean; holds: string[]; type_role: string; typography: DsType; colors: Record<string, DsColor>; contrast: { pair: string; ratio: number; needs: number; passes: boolean }[] };
export type DsPage = { format?: string; width?: number; height?: number | null; unit?: string; orientation?: string; margins?: Record<string, number>; columns?: number };
export type DsLogo = { url: string; source: string; found: string; background: string; tone: string | null; vector_copy: boolean; chosen?: DsChosen };
export type DsDoc = {
  brand: { id: string; name: string | null };
  document: { id: string; label: string; why?: string; archetype: { id: string; label: string }; medium: string; page: DsPage };
  colors: Record<string, DsColor>;
  logo?: { on_light: DsLogo | null; on_dark: DsLogo | null; position: string | null; position_from: string | null };
  typography: { unit: string; body_size: string; roles: Record<string, DsType> };
  blocks: DsBlock[];
  rules: { brand: { id: string; statement: string }[]; avoid: { colors: string[]; fonts: string[] }; format_guidance: string[] };
  examples: { source: string; page_images?: string[]; drift: { what: string; expected: string; found: string }[] }[];
  owner_choices?: { part: string; label: string; value: string; scope: string; applied: boolean }[];
  status: { ready: boolean; notes: string[]; open_questions: string[] };
};

/**
 * What makes the parts of the picture clickable (card 6). Without it the picture is only a picture.
 * `name`: the accessible name of a part ("Subject line: primary colour #004FE1. Change"), or null if nothing
 * can be picked for it. A part without a name is not a target. `open` is called with the element to anchor to.
 */
export type Picking = { name: (target: PickTarget) => string | null; open: (target: PickTarget, anchor: HTMLElement) => void };
/** Empty for an element that is not a target; otherwise all of it. */
type HitProps = Partial<{
  className: string;
  role: "button" | "group";
  tabIndex: number;
  "aria-label": string;
  "aria-haspopup": "dialog";
  "data-hit": string;
  onClick: (e: MouseEvent<HTMLElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}>;

const MM = 96 / 25.4;
const PT = 96 / 72;
/** A length of the design system in CSS pixels at full size. */
export const px = (size: string | number, unit = "px") => {
  const n = typeof size === "number" ? size : parseFloat(size);
  const u = typeof size === "number" ? unit : (/[a-z]+$/.exec(size)?.[0] ?? unit);
  return n * (u === "mm" ? MM : u === "pt" ? PT : u === "in" ? 96 : 1);
};
export const fontOf = (name: string) => `"${name.replace(/["\\]/g, "")}", system-ui, sans-serif`;
const isLight = (hex: string | undefined) => {
  try {
    return hexToOklch(hex ?? "#FFFFFF").L > 0.72;
  } catch {
    return true;
  }
};
const near = (a: string, b: string) => {
  try {
    return deltaE00(a, b) < 10;
  } catch {
    return false;
  }
};

type Ctx = {
  doc: DsDoc;
  /** the company's name, for letterheads and footers */
  name: string;
  /** body size in px at full size */
  u: number;
  /** one step of the page: a millimetre on paper, a 210th of the width on a screen format */
  mm: number;
  bg: string;
  ink: string;
  get: (id: string) => DsBlock | undefined;
  role: (name: string, color?: string) => CSSProperties;
  /** the block's own typeface, size, weight and text colour */
  of: (b: DsBlock) => CSSProperties;
  fill: (b: DsBlock | undefined) => string | undefined;
  /** whether single blocks are targets: only where the picture is large enough to hit them; below that the whole sheet is one target */
  fine: boolean;
  /** the attributes that make an element a click and keyboard target for a part; nothing when the picture is not for picking */
  target: (t: PickTarget, tabIndex?: number) => HitProps;
  /** the same for a block of the document, spread onto the element that draws it */
  hit: (b: DsBlock | undefined) => HitProps;
};

const typeStyle = (t: DsType, color?: string): CSSProperties => ({ fontFamily: fontOf(t.font), fontSize: px(t.size), fontWeight: t.weight, lineHeight: t.line_height, color });

const hitKey = (t: PickTarget) => (t.kind === "block" ? `block:${t.block}` : t.kind === "logo" ? `logo:${t.on}` : t.kind === "slot" ? `slot:${t.slot}` : "sheet");

function context(doc: DsDoc, width: number, pick?: Picking): Ctx {
  const p = doc.document.page;
  const unit = p.unit ?? "mm";
  const roles = doc.typography.roles;
  const ink = doc.colors.text?.value ?? "#1A1A1A";
  const kind = doc.document.archetype.id;
  // the width one sheet gets in the picture (see DocPicture): two to a row for slides and report pages
  const sheet = kind === "slides" || kind === "report" ? (width - 10) / 2 : kind === "large-format" ? width * 0.8 : width;
  const fine = sheet / px(p.width ?? 210, unit) >= 0.3;
  const target = (t: PickTarget, tabIndex = -1): HitProps => {
    const name = pick?.name(t);
    if (!pick || !name) return {};
    return {
      className: "dp-hit",
      // A sheet holds its parts, which are buttons themselves: as a button it would hide them from a screen
      // reader (a button's content is presentational), so it is a group that also answers to Enter.
      role: t.kind === "sheet" ? "group" : "button",
      // one tab stop per sheet (the sheet itself); the arrow keys move between its parts (see Sheet)
      tabIndex,
      "aria-label": t.kind === "sheet" ? `${name} Arrow keys move between its parts.` : name,
      "aria-haspopup": "dialog",
      "data-hit": hitKey(t),
      onClick: (e) => {
        e.stopPropagation(); // the innermost part under the pointer is the one meant
        pick.open(t, e.currentTarget);
      },
      onKeyDown: (e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        pick.open(t, e.currentTarget);
      },
    };
  };
  return {
    fine,
    target,
    hit: (b) => (b && fine ? target({ kind: "block", block: b.id }) : {}),
    doc,
    name: doc.brand.name ?? "Company",
    u: px(doc.typography.body_size),
    mm: unit === "mm" ? MM : px(p.width ?? 1200, unit) / 210,
    bg: doc.colors.background?.value ?? "#FFFFFF",
    ink,
    get: (id) => doc.blocks.find((b) => b.id === id),
    role: (name, color) => typeStyle(roles[name] ?? roles.body, color ?? ink),
    of: (b) => typeStyle(b.typography, b.colors.text?.value ?? ink),
    fill: (b) => b?.colors.fill?.value,
  };
}

// ------------------------------------------------------------------------------- small parts

/** Lines of running text, shown as bars: the picture is about where text goes, not what it says. */
function Para({ lines, last = 62, gap = 0.9 }: { lines: number; last?: number; gap?: number }) {
  const widths = [100, 96, 98, 93, 99, 95];
  return (
    <div className="dp-para" style={{ marginTop: `${gap}em` }}>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="dp-greek" style={{ width: `${i === lines - 1 && lines > 1 ? last : widths[i % widths.length]}%` }} />
      ))}
    </div>
  );
}

const lightness = (hex: string) => {
  try {
    return hexToOklch(hex).L;
  } catch {
    return 1;
  }
};

// A logo found in the sources is a crop: the mark plus the colour it stood on. To put a one-colour mark on
// another surface, that colour is taken out again: every pixel gets the transparency which, laid over the
// crop's background, gives the pixel back. What is left is the mark alone, as the real logo file would be.
const cutOuts = new Map<string, Promise<string | null>>();
function cutOut(url: string, declared: string): Promise<string | null> {
  let done = cutOuts.get(url);
  if (done) return done;
  done = new Promise<string | null>((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const g = canvas.getContext("2d");
        if (!g || !canvas.width || !canvas.height) return resolve(null);
        g.drawImage(img, 0, 0);
        const data = g.getImageData(0, 0, canvas.width, canvas.height);
        const d = data.data;
        // the background as the picture itself has it: its four corners, if they agree; else the measured one
        const at = (x: number, y: number) => [0, 1, 2].map((c) => d[(y * canvas.width + x) * 4 + c]);
        const corners = [at(0, 0), at(canvas.width - 1, 0), at(0, canvas.height - 1), at(canvas.width - 1, canvas.height - 1)];
        const agree = corners.every((k) => k.every((v, c) => Math.abs(v - corners[0][c]) <= 10));
        const bg = agree ? corners[0] : [0, 1, 2].map((c) => parseInt(declared.slice(1 + c * 2, 3 + c * 2), 16) || 0);
        for (let i = 0; i < d.length; i += 4) {
          let alpha = 0;
          for (let c = 0; c < 3; c++) {
            const v = d[i + c];
            const k = bg[c];
            alpha = Math.max(alpha, v > k ? (v - k) / (255 - k || 1) : v < k ? (k - v) / (k || 1) : 0);
          }
          if (alpha < 0.08) {
            d[i + 3] = 0; // compression noise around the mark, not the mark
            continue;
          }
          for (let c = 0; c < 3; c++) d[i + c] = Math.max(0, Math.min(255, Math.round(bg[c] + (d[i + c] - bg[c]) / alpha)));
          d[i + 3] = Math.round(d[i + 3] * Math.min(1, alpha));
        }
        g.putImageData(data, 0, 0);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(null);
      }
    };
    img.src = url;
  });
  cutOuts.set(url, done);
  return done;
}

function useCutOut(logo: DsLogo | null, wanted: boolean): string | null {
  const [ready, setReady] = useState<{ url: string; src: string } | null>(null);
  const url = wanted ? (logo?.url ?? null) : null;
  const background = logo?.background ?? "#FFFFFF";
  useEffect(() => {
    let alive = true;
    if (url) cutOut(url, background).then((src) => alive && src && setReady({ url, src }));
    return () => {
      alive = false;
    };
  }, [url, background]);
  return ready && ready.url === url ? ready.src : null;
}

/**
 * The logo for the surface it stands on.
 *  - A one-colour mark (dark or light) is cut free of its background and stands directly on the surface: the
 *    light one on dark surfaces, the dark one on light surfaces.
 *  - A mark in several colours keeps the colour it was found on, because taking a colour out could take part
 *    of the mark with it. Where that colour is the surface's own, nothing shows; elsewhere it is a plate.
 * Without any logo: a dashed box that says so.
 */
function Mark({ c, on, h }: { c: Ctx; on: string; h: number }) {
  const logo = c.doc.logo;
  const onL = lightness(on);
  const dark = onL <= 0.72;
  const candidates = (dark ? [logo?.on_dark, logo?.on_light] : [logo?.on_light, logo?.on_dark]).filter((l): l is DsLogo => !!l);
  // a dark mark shows on a surface that is not dark, a light mark on one that is not light
  const shows = (l: DsLogo) => (l.tone === "dark" ? onL > 0.5 : l.tone === "light" ? onL < 0.75 : false);
  const same = (l: DsLogo) => {
    try {
      return deltaE00(l.background, on) < 3;
    } catch {
      return false;
    }
  };
  const free = candidates.find(shows);
  const pick = free ?? candidates.find(same) ?? candidates[0] ?? null;
  const cut = useCutOut(pick, !!free);
  // the logo is a target of its own inside the block it stands in: which version depends on the surface under it
  const hit = c.fine ? c.target({ kind: "logo", on: dark ? "dark" : "light" }) : {};
  if (!pick)
    return (
      <span {...hit} className={`dp-nologo ${hit.className ?? ""}`} style={{ height: h, width: h * 2.8, fontSize: h * 0.34, color: dark ? "#FFFFFF" : c.ink }}>
        logo
      </span>
    );
  const size: CSSProperties = { height: h, maxWidth: h * 5.5, objectFit: "contain", objectPosition: "left center", display: "block" };
  // eslint-disable-next-line @next/next/no-img-element
  if (free && cut) return <img {...hit} src={cut} alt="" style={size} />;
  // eslint-disable-next-line @next/next/no-img-element
  if (same(pick)) return <img {...hit} src={pick.url} alt="" style={size} />;
  // until the cut-out is there, and for a mark in several colours cropped on white: white disappears into a
  // lighter surface, black into a darker one
  const cropL = lightness(pick.background);
  const blend = cropL > 0.9 && onL > 0.4 && (free || onL > 0.85) ? "multiply" : cropL < 0.2 && onL < 0.8 && free ? "screen" : null;
  // eslint-disable-next-line @next/next/no-img-element
  if (blend) return <img {...hit} src={pick.url} alt="" style={{ ...size, mixBlendMode: blend }} />;
  return (
    <span {...hit} style={{ display: "inline-flex", background: pick.background, padding: h * 0.22, borderRadius: h * 0.14, flex: "none" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={pick.url} alt="" style={size} />
    </span>
  );
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const Rule = ({ color, gap = 0 }: { color: string | undefined; gap?: number }) => <div style={{ borderTop: `1px solid ${color ?? "currentColor"}`, margin: `${gap}px 0` }} />;

const SAMPLE_ROWS: Record<string, string[]> = {
  position: ["1", "2", "3"],
  description: ["Consulting, per day", "Workshop, fixed price", "Travel, per trip"],
  quantity: ["2", "1", "5"],
  "unit price": ["480.00", "1,250.00", "36.00"],
  total: ["960.00", "1,250.00", "180.00"],
};
const COLUMN_NAME: Record<string, string> = { position: "Pos.", description: "Description", quantity: "Qty", "unit price": "Unit price", total: "Total" };

/** A table with a header row in the block's header colours and three sample rows on its rule colour. */
function ItemsTable({ c, b, rows = 3 }: { c: Ctx; b: DsBlock; rows?: number }) {
  const cols = b.holds.slice(0, 5);
  const numeric = (h: string) => !/description|name|caption|chart/.test(h) && h !== "position";
  const size = px(b.typography.size);
  const pad = `${size * 0.42}px ${size * 0.6}px`;
  const rule = b.colors.rule?.value ?? `${c.ink}22`;
  return (
    <div {...c.hit(b)} style={{ ...c.of(b), display: "grid", gridTemplateColumns: cols.map((h) => (/description|chart|name/.test(h) ? "3.2fr" : h === "position" ? "0.6fr" : "1.1fr")).join(" ") }}>
      {cols.map((h) => (
        <span key={h} style={{ background: b.colors.header_fill?.value, color: b.colors.header_text?.value, padding: pad, fontWeight: 700, textAlign: numeric(h) ? "right" : "left" }}>
          {COLUMN_NAME[h] ?? sentence(h)}
        </span>
      ))}
      {Array.from({ length: rows }, (_, r) =>
        cols.map((h) => (
          <span key={`${r}-${h}`} style={{ padding: pad, borderBottom: `1px solid ${rule}`, textAlign: numeric(h) ? "right" : "left" }}>
            {SAMPLE_ROWS[h]?.[r] ?? <span className="dp-greek" style={{ width: "70%", display: "inline-block" }} />}
          </span>
        )),
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------- the page and its scale

/** The arrow keys move between the parts of one sheet; a part drawn in several places (the body text of a letter) is one stop. */
function moveBetweenParts(e: KeyboardEvent<HTMLElement>) {
  const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
  if (!step && e.key !== "Home" && e.key !== "End") return;
  const page = e.currentTarget;
  const stops = [page, ...Array.from(page.querySelectorAll<HTMLElement>("[data-hit]"))].filter((el, i, all) => all.findIndex((x) => x.dataset.hit === el.dataset.hit) === i);
  if (stops.length < 2) return;
  const at = stops.findIndex((el) => el.dataset.hit === (document.activeElement as HTMLElement | null)?.dataset?.hit);
  const next = e.key === "Home" ? 0 : e.key === "End" ? stops.length - 1 : (Math.max(0, at) + step + stops.length) % stops.length;
  e.preventDefault();
  stops[next].focus();
}

function Sheet({ doc, width, pad, background, children, height, c, title = "Page", blocks }: { doc: DsDoc; width: number; pad?: string; background?: string; children: ReactNode; height?: number; c?: Ctx; title?: string; blocks?: (DsBlock | undefined)[] }) {
  const p = doc.document.page;
  const unit = p.unit ?? "mm";
  const w = px(p.width ?? 210, unit);
  const h = height ?? (p.height ? px(p.height, unit) : w * 1.3);
  const k = width / w;
  const m = p.margins ?? {};
  const padding = pad ?? ["top", "right", "bottom", "left"].map((s) => `${px(m[s] ?? (unit === "mm" ? 20 : w * 0.06), unit)}px`).join(" ");
  // The sheet is a target too, and the one tab stop of its parts. Where the blocks are large enough to hit, it
  // stands for the paper alone; on a small sheet (a slide, a report page) it stands for everything drawn on it.
  const hit = c ? c.target({ kind: "sheet", title, blocks: c.fine ? null : (blocks ?? doc.blocks).filter((b): b is DsBlock => !!b).map((b) => b.id) }, 0) : {};
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    hit.onKeyDown?.(e);
    if (!e.defaultPrevented) moveBetweenParts(e);
  };
  return (
    // --dp-k: the scale of the page, so that an outline drawn inside it can be as wide as one outside
    <div className="dp-frame" style={{ width, height: h * k, ["--dp-k" as string]: k }}>
      <div {...hit} className={`dp-page ${hit.className ?? ""}`} onKeyDown={hit.onKeyDown ? keys : undefined} style={{ width: w, height: h, transform: `scale(${k})`, background: background ?? doc.colors.background?.value ?? "#FFFFFF", color: doc.colors.text?.value, padding }}>
        {children}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------------------- letter: offer, invoice, delivery note, business letter

function Letter({ c }: { c: Ctx }) {
  const g = c.get;
  const mm = c.mm;
  const position = c.doc.logo?.position ?? "top right";
  const kind = c.doc.document.label.split("/")[0].trim();
  const [head, rec, reference, subject, body, table, totals, notice, closing, footer] = ["letterhead", "recipient", "reference", "subject", "body", "items-table", "totals", "notice", "closing", "footer"].map(g);
  const caption = c.role("caption");
  // an offer or an invoice has a number, a table and a validity; a plain letter has a subject and a reference
  const priced = !!table;
  return (
    <>
      {head && (
        <div {...c.hit(head)} style={{ ...c.of(head), display: "flex", alignItems: "center", minHeight: 15 * mm, justifyContent: /centre/.test(position) ? "center" : "space-between", flexDirection: /right/.test(position) ? "row-reverse" : "row" }}>
          <Mark c={c} on={c.bg} h={11 * mm} />
          {!/centre/.test(position) && <span style={{ opacity: 0.7 }}>{c.name}</span>}
        </div>
      )}
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 * mm, marginTop: 9 * mm }}>
        {rec && (
          <div {...c.hit(rec)} style={{ ...c.of(rec), width: 85 * mm, minHeight: 34 * mm }}>
            <div style={{ ...caption, opacity: 0.6, borderBottom: `1px solid ${c.ink}40`, paddingBottom: 0.8 * mm, marginBottom: 2.4 * mm, whiteSpace: "nowrap", overflow: "hidden" }}>{c.name} · 1 Sample Street · 12345 Sample City</div>
            <div>Sample Customer Ltd</div>
            <div>Ms Jane Doe</div>
            <div>2 Example Road</div>
            <div>54321 Example Town</div>
          </div>
        )}
        {reference && (
          <div {...c.hit(reference)} style={{ ...c.of(reference), display: "grid", gridTemplateColumns: "auto auto", gap: `${1 * mm}px ${5 * mm}px`, alignContent: "start", justifyContent: "end" }}>
            {[["Date", "28 Nov 2026"], [priced ? `${kind} no.` : "Our reference", priced ? "2026-0042" : "JS-0042"], ["Contact", "J. Smith"]].map(([k, v]) => (
              <span key={k} style={{ display: "contents" }}>
                <span style={{ opacity: 0.6 }}>{k}</span>
                <span style={{ textAlign: "right" }}>{v}</span>
              </span>
            ))}
          </div>
        )}
      </div>
      {subject && <div {...c.hit(subject)} style={{ ...c.of(subject), marginTop: 10 * mm }}>{priced ? `${kind} 2026-0042` : "What this letter is about"}</div>}
      {body && (
        <div {...c.hit(body)} style={{ ...c.of(body), marginTop: 4.5 * mm }}>
          <div>Dear Ms Doe,</div>
          <Para lines={table ? 2 : 4} />
          {!table && <Para lines={5} last={48} />}
          {!table && <Para lines={3} last={71} />}
        </div>
      )}
      {table && (
        <div style={{ marginTop: 6 * mm }}>
          <ItemsTable c={c} b={table} />
        </div>
      )}
      {totals && (
        <div {...c.hit(totals)} style={{ ...c.of(totals), marginTop: 3 * mm, marginLeft: "auto", width: "44%", display: "grid", gridTemplateColumns: "1fr auto", gap: `${1.1 * mm}px ${4 * mm}px` }}>
          <span style={{ opacity: 0.7 }}>Net</span>
          <span style={{ textAlign: "right" }}>2,390.00</span>
          <span style={{ opacity: 0.7 }}>VAT 19 %</span>
          <span style={{ textAlign: "right" }}>454.10</span>
          <span style={{ gridColumn: "1 / -1", borderTop: `1.5px solid ${totals.colors.rule?.value ?? c.ink}` }} />
          <span style={{ fontWeight: 700 }}>Total EUR</span>
          <span style={{ textAlign: "right", fontWeight: 700 }}>2,844.10</span>
        </div>
      )}
      {notice && <div {...c.hit(notice)} style={{ ...c.of(notice), background: c.fill(notice), marginTop: 6 * mm, padding: `${2.4 * mm}px ${3.4 * mm}px`, borderRadius: 1.2 * mm }}>{priced ? `This ${kind.toLowerCase()} is valid until 31 December 2026.` : "One deadline or condition, set apart so it is not missed."}</div>}
      {body && table && (
        <div {...c.hit(body)} style={c.of(body)}>
          <Para lines={2} last={54} gap={1.3} />
        </div>
      )}
      {closing && (
        <div {...c.hit(closing)} style={{ ...c.of(closing), marginTop: 7 * mm }}>
          <div>Kind regards</div>
          <svg viewBox="0 0 120 34" style={{ display: "block", height: 9 * mm, margin: `${1 * mm}px 0`, opacity: 0.75 }} aria-hidden>
            <path d="M4 26c8-14 14-22 18-20s-6 22-2 22 10-16 14-16-2 14 3 14 9-12 13-12 0 10 5 10 12-9 22-8 18 3 38 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <div>Jane Smith</div>
        </div>
      )}
      {footer && (
        <div {...c.hit(footer)} style={{ ...c.of(footer), marginTop: "auto", paddingTop: 2.6 * mm, borderTop: `1px solid ${footer.colors.rule?.value ?? `${c.ink}30`}`, display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 4 * mm }}>
          {[[c.name, "1 Sample Street", "12345 Sample City"], ["Register court Sample City", "HRB 000000", "VAT ID DE000000000"], ["Sample Bank", "IBAN DE00 0000 0000 0000", "BIC SAMPLEXX"], ["Phone +00 000 000000", "hello@example.com", "www.example.com"]].map((col) => (
            <div key={col[1]}>
              {col.map((line) => (
                <div key={line} style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "clip" }}>
                  {line}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------- one-pager: brochure page, datasheet, product sheet

function OnePager({ c }: { c: Ctx }) {
  const g = c.get;
  const mm = c.mm;
  const [hero, lead, facts, features, proof, cta, footer] = ["hero", "lead", "key-facts", "features", "proof", "call-to-action", "footer"].map(g);
  const small = (color?: string) => c.role("small", color);
  const heroFill = c.fill(hero) ?? c.bg;
  return (
    <>
      {hero && (
        <div {...c.hit(hero)} style={{ ...c.of(hero), background: heroFill, borderRadius: 2.2 * mm, padding: `${8 * mm}px ${9 * mm}px ${9 * mm}px`, minHeight: 88 * mm, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <Mark c={c} on={heroFill} h={10 * mm} />
          <div>
            <div style={{ ...small(hero.colors.text?.value), textTransform: "uppercase", letterSpacing: "0.08em", opacity: 0.8, marginBottom: 1.6 * mm }}>{c.name}</div>
            <div>{c.doc.document.label.split("/")[0].trim()}</div>
          </div>
        </div>
      )}
      {lead && (
        <div {...c.hit(lead)} style={{ ...c.of(lead), marginTop: 8 * mm, maxWidth: "88%" }}>
          <Para lines={2} last={58} gap={0} />
        </div>
      )}
      {facts && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 * mm, marginTop: 10 * mm }}>
          {[["24 h", "from order to delivery"], ["98 %", "delivered on time"], ["3×", "faster than before"]].map(([n, label]) => (
            <div key={n}>
              <div {...c.hit(facts)} style={{ ...c.of(facts), color: c.doc.colors.primary?.value && !isLight(c.doc.colors.primary.value) ? c.doc.colors.primary.value : facts.colors.text?.value, fontSize: px(facts.typography.size) * 1.5 }}>{n}</div>
              <div style={small()}>{label}</div>
            </div>
          ))}
        </div>
      )}
      {features && (
        <div {...c.hit(features)} style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 5 * mm, marginTop: 9 * mm }}>
          {["First benefit", "Second benefit", "Third benefit", "Fourth benefit", "Fifth benefit", "Sixth benefit"].map((title) => (
            <div key={title} style={{ ...c.of(features), background: c.fill(features), padding: c.fill(features) ? `${3.6 * mm}px ${4 * mm}px ${4.4 * mm}px` : 0, borderRadius: 1.6 * mm }}>
              <div style={{ fontWeight: 700 }}>{title}</div>
              <Para lines={3} last={55} gap={0.5} />
            </div>
          ))}
        </div>
      )}
      {proof && (
        <div {...c.hit(proof)} style={{ ...c.of(proof), marginTop: 9 * mm, paddingLeft: 5 * mm, borderLeft: `${0.9 * mm}px solid ${c.doc.colors.primary?.value ?? c.ink}` }}>
          <div>“What changed for a customer, in the customer&rsquo;s own words.”</div>
          <div style={{ ...small(), opacity: 0.7, marginTop: 1.5 * mm }}>Name, role, company</div>
        </div>
      )}
      {cta && (
        <div {...c.hit(cta)} style={{ ...c.of(cta), background: c.fill(cta), marginTop: 9 * mm, padding: `${5 * mm}px ${6 * mm}px`, borderRadius: 2 * mm, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6 * mm }}>
          <div>
            <div style={{ fontWeight: 700 }}>One clear next step</div>
            <div style={{ ...small(cta.colors.text?.value), opacity: 0.92 }}>hello@example.com · +00 000 000000</div>
          </div>
          <span style={{ background: cta.colors.text?.value, color: c.fill(cta) ?? c.bg, fontWeight: 700, padding: `${2.4 * mm}px ${5 * mm}px`, borderRadius: 99, whiteSpace: "nowrap" }}>Get in touch</span>
        </div>
      )}
      {footer && (
        <div {...c.hit(footer)} style={{ ...c.of(footer), marginTop: "auto", display: "flex", justifyContent: "space-between", opacity: 0.75 }}>
          <span>{c.name} · legal entity</span>
          <span>www.example.com</span>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------- report: two pages, the cover and an inside page

function ReportCover({ c }: { c: Ctx }) {
  const cover = c.get("cover");
  if (!cover) return null;
  const on = c.fill(cover) ?? c.bg;
  return (
    <div {...c.hit(cover)} style={{ ...c.of(cover), flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
      <Mark c={c} on={on} h={13 * c.mm} />
      <div>
        <div>{c.doc.document.label.split("/")[0].trim()}</div>
        <div style={{ ...c.role("lead", cover.colors.text?.value), opacity: 0.85, marginTop: 4 * c.mm }}>Prepared for Sample Customer Ltd</div>
        <div style={{ ...c.role("small", cover.colors.text?.value), opacity: 0.7, marginTop: 1.5 * c.mm }}>28 November 2026</div>
      </div>
    </div>
  );
}

function ReportInside({ c }: { c: Ctx }) {
  const g = c.get;
  const mm = c.mm;
  const [heading, sub, lead, body, figure, callout, footer] = ["section-heading", "sub-heading", "lead", "body", "figure", "callout", "footer"].map(g);
  const roles = c.doc.typography.roles;
  // charts take the brand's colours in the order they are declared; a colour too pale to see on the page is skipped
  const palette = [c.doc.colors.primary?.value, c.doc.colors.secondary?.value, c.doc.colors.accent?.value].filter((v, i, all): v is string => !!v && !near(v, c.bg) && !all.slice(0, i).some((earlier) => earlier && near(earlier, v)));
  const bar = (i: number) => palette[i % Math.max(1, palette.length)] ?? c.ink;
  return (
    <>
      {heading && <div {...c.hit(heading)} style={c.of(heading)}>1 Section heading</div>}
      {lead && (
        <div {...c.hit(lead)} style={{ ...c.of(lead), marginTop: 3 * mm }}>
          <Para lines={2} last={66} gap={0} />
        </div>
      )}
      {body && (
        <div {...c.hit(body)} style={{ ...c.of(body), marginTop: 4 * mm }}>
          <Para lines={5} last={40} gap={0} />
        </div>
      )}
      {sub && <div {...c.hit(sub)} style={{ ...c.of(sub), marginTop: 7 * mm }}>1.1 Sub-heading</div>}
      {body && (
        <div {...c.hit(body)} style={c.of(body)}>
          <Para lines={3} last={72} gap={0.6} />
        </div>
      )}
      {figure && (
        <div style={{ marginTop: 6 * mm, display: "grid", gridTemplateColumns: "1fr 1.15fr", gap: 8 * mm, alignItems: "end" }}>
          <div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 2.4 * mm, height: 40 * mm, borderBottom: `1px solid ${c.ink}55` }}>
              {[46, 62, 55, 78, 100].map((h, i) => (
                <span key={i} style={{ flex: 1, height: `${h}%`, background: bar(i === 4 ? 0 : 1), opacity: i === 4 || palette.length > 1 ? 1 : 0.45, borderRadius: `${0.6 * mm}px ${0.6 * mm}px 0 0` }} />
              ))}
            </div>
            <div {...c.hit(figure)} style={{ ...c.of(figure), opacity: 0.7, marginTop: 1.6 * mm }}>Figure 1: what the chart shows</div>
          </div>
          <div>
            <ItemsTable c={c} b={{ ...figure, typography: roles.small ?? roles.body, holds: ["description", "quantity", "total"] }} />
            <div {...c.hit(figure)} style={{ ...c.of(figure), opacity: 0.7, marginTop: 1.6 * mm }}>Table 1: what the table shows</div>
          </div>
        </div>
      )}
      {callout && (
        <div {...c.hit(callout)} style={{ ...c.of(callout), background: c.fill(callout), marginTop: 7 * mm, padding: `${5 * mm}px ${6 * mm}px`, borderRadius: 1.6 * mm, borderLeft: callout.colors.rule ? `${1 * mm}px solid ${callout.colors.rule.value}` : undefined }}>One key number or a quote that carries the section.</div>
      )}
      {sub && <div {...c.hit(sub)} style={{ ...c.of(sub), marginTop: 7 * mm }}>1.2 Sub-heading</div>}
      {body && (
        <div {...c.hit(body)} style={c.of(body)}>
          <Para lines={5} last={58} gap={0.6} />
          <Para lines={3} last={44} />
        </div>
      )}
      {footer && (
        <div {...c.hit(footer)} style={{ ...c.of(footer), marginTop: "auto", display: "flex", justifyContent: "space-between", opacity: 0.75 }}>
          <span>{c.doc.document.label.split("/")[0].trim()}</span>
          <span>2</span>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------- agreement, form, list

function Agreement({ c }: { c: Ctx }) {
  const g = c.get;
  const mm = c.mm;
  const [header, title, parties, clauseHeading, clause, definition, signature, footer] = ["header", "title", "parties", "clause-heading", "clause", "definition", "signature", "footer"].map(g);
  const clauses = (n: number, lines: number[]) =>
    clause && (
      <div {...c.hit(clause)} style={c.of(clause)}>
        {lines.map((count, i) => (
          <div key={i} style={{ display: "grid", gridTemplateColumns: `${9 * mm}px 1fr`, marginTop: 2.2 * mm }}>
            <span>
              {n}.{i + 1}
            </span>
            <Para lines={count} last={64} gap={0} />
          </div>
        ))}
      </div>
    );
  return (
    <>
      {header && (
        <div {...c.hit(header)} style={{ ...c.of(header), display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Mark c={c} on={c.bg} h={9 * mm} />
          <span style={{ opacity: 0.7 }}>{c.doc.document.label.split("/")[0].trim()}</span>
        </div>
      )}
      {title && (
        <div {...c.hit(title)} style={{ ...c.of(title), marginTop: 10 * mm }}>
          {c.doc.document.label.split("/")[0].trim()}
          <div style={{ ...c.role("small"), opacity: 0.7, marginTop: 1.4 * mm }}>Version 1.0 · 28 November 2026</div>
        </div>
      )}
      {parties && (
        <div {...c.hit(parties)} style={{ ...c.of(parties), marginTop: 6 * mm, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 * mm }}>
          <div>
            <div style={{ opacity: 0.6 }}>Between</div>
            <div style={{ fontWeight: 700 }}>{c.name}</div>
            <div>1 Sample Street, 12345 Sample City</div>
          </div>
          <div>
            <div style={{ opacity: 0.6 }}>and</div>
            <div style={{ fontWeight: 700 }}>Sample Customer Ltd</div>
            <div>2 Example Road, 54321 Example Town</div>
          </div>
        </div>
      )}
      {clauseHeading && <div {...c.hit(clauseHeading)} style={{ ...c.of(clauseHeading), marginTop: 8 * mm }}>1 Subject of the agreement</div>}
      {clauses(1, [3, 2])}
      {definition && (
        <div {...c.hit(definition)} style={{ ...c.of(definition), marginTop: 3 * mm, marginLeft: 9 * mm, display: "grid", gridTemplateColumns: `${30 * mm}px 1fr`, gap: `${1.4 * mm}px ${3 * mm}px` }}>
          <b>“Services”</b>
          <Para lines={1} gap={0} />
          <b>“Term”</b>
          <Para lines={1} gap={0} />
        </div>
      )}
      {clauseHeading && <div {...c.hit(clauseHeading)} style={{ ...c.of(clauseHeading), marginTop: 7 * mm }}>2 Term and termination</div>}
      {clauses(2, [3, 3, 2])}
      {clauseHeading && <div {...c.hit(clauseHeading)} style={{ ...c.of(clauseHeading), marginTop: 7 * mm }}>3 Fees and payment</div>}
      {clauses(3, [2, 3])}
      {signature && (
        <div {...c.hit(signature)} style={{ ...c.of(signature), marginTop: 12 * mm, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 * mm }}>
          {[c.name, "Sample Customer Ltd"].map((who) => (
            <div key={who}>
              <div style={{ opacity: 0.6 }}>Sample City, 28 November 2026</div>
              <div style={{ borderBottom: `1px solid ${c.ink}`, height: 12 * mm }} />
              <div style={{ marginTop: 1 * mm }}>{who}</div>
            </div>
          ))}
        </div>
      )}
      {footer && (
        <div {...c.hit(footer)} style={{ ...c.of(footer), marginTop: "auto", display: "flex", justifyContent: "space-between", opacity: 0.75 }}>
          <span>Version 1.0</span>
          <span>Page 1 of 4</span>
          <span>{c.name}</span>
        </div>
      )}
    </>
  );
}

function Form({ c }: { c: Ctx }) {
  const g = c.get;
  const mm = c.mm;
  const [header, meta, section, field, grid, signatures, footer] = ["header", "meta", "section", "field", "grid", "signatures", "footer"].map(g);
  const line = `1px solid ${c.ink}99`;
  const fields = (labels: string[]) =>
    field && (
      <div {...c.hit(field)} style={{ ...c.of(field), display: "grid", gridTemplateColumns: "1fr 1fr", gap: `${4 * mm}px ${8 * mm}px`, marginTop: 3 * mm }}>
        {labels.map((label) => (
          <div key={label}>
            <div style={{ opacity: 0.7 }}>{label}</div>
            <div style={{ borderBottom: line, height: 7 * mm }} />
          </div>
        ))}
      </div>
    );
  return (
    <>
      {header && (
        <div {...c.hit(header)} style={{ ...c.of(header), display: "flex", justifyContent: "space-between", alignItems: "flex-end", paddingBottom: 3 * mm, borderBottom: `1.5px solid ${c.ink}` }}>
          <Mark c={c} on={c.bg} h={10 * mm} />
          <div style={{ textAlign: "right" }}>
            <div>{c.doc.document.label.split("/")[0].trim()}</div>
            <div style={{ ...c.role("small"), opacity: 0.7 }}>No. 2026-0042</div>
          </div>
        </div>
      )}
      {meta && (
        <div {...c.hit(meta)} style={{ ...c.of(meta), display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 * mm, marginTop: 5 * mm }}>
          {["Date", "Customer", "Site or order"].map((label) => (
            <div key={label}>
              <div style={{ opacity: 0.7 }}>{label}</div>
              <div style={{ borderBottom: line, height: 6.5 * mm }} />
            </div>
          ))}
        </div>
      )}
      {section && <div {...c.hit(section)} style={{ ...c.of(section), marginTop: 8 * mm }}>1 Details</div>}
      {fields(["Name", "Phone", "Address", "E-mail"])}
      {section && <div {...c.hit(section)} style={{ ...c.of(section), marginTop: 8 * mm }}>2 Items</div>}
      {grid && (
        <div {...c.hit(grid)} style={{ ...c.of(grid), marginTop: 3 * mm, display: "grid", gridTemplateColumns: "0.6fr 3fr 1fr 1fr" }}>
          {["Pos.", "Description", "Quantity", "Checked"].map((h) => (
            <span key={h} style={{ background: grid.colors.header_fill?.value, color: grid.colors.header_text?.value, fontWeight: 700, padding: `${1.6 * mm}px ${2 * mm}px`, border: `1px solid ${grid.colors.rule?.value ?? `${c.ink}55`}` }}>
              {h}
            </span>
          ))}
          {Array.from({ length: 32 }, (_, i) => (
            <span key={i} style={{ height: 8 * mm, border: `1px solid ${grid.colors.rule?.value ?? `${c.ink}55`}`, borderTop: 0 }} />
          ))}
        </div>
      )}
      {section && <div {...c.hit(section)} style={{ ...c.of(section), marginTop: 8 * mm }}>3 Remarks</div>}
      {field && (
        <div {...c.hit(field)} style={{ ...c.of(field), marginTop: 3 * mm }}>
          <div style={{ opacity: 0.7 }}>What was done, what is still open</div>
          {[0, 1, 2].map((i) => (
            <div key={i} style={{ borderBottom: line, height: 7.5 * mm }} />
          ))}
        </div>
      )}
      {signatures && (
        <div {...c.hit(signatures)} style={{ ...c.of(signatures), marginTop: 12 * mm, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 * mm }}>
          {["Place, date, signature of the customer", `Place, date, signature for ${c.name}`].map((label) => (
            <div key={label}>
              <div style={{ borderBottom: line, height: 12 * mm }} />
              <div style={{ opacity: 0.7, marginTop: 1 * mm }}>{label}</div>
            </div>
          ))}
        </div>
      )}
      {footer && (
        <div {...c.hit(footer)} style={{ ...c.of(footer), marginTop: "auto", display: "flex", justifyContent: "space-between", opacity: 0.75 }}>
          <span>{c.name} · legal entity</span>
          <span>Form version 1.0</span>
        </div>
      )}
    </>
  );
}

function List({ c }: { c: Ctx }) {
  const g = c.get;
  const mm = c.mm;
  const [title, group, item, note, highlight, footer] = ["title", "group-heading", "item", "note", "highlight", "footer"].map(g);
  const items = (rows: [string, string][]) =>
    item &&
    rows.map(([name, price]) => (
      <div key={name} {...c.hit(item)} style={{ ...c.of(item), display: "grid", gridTemplateColumns: "1fr auto", gap: 3 * mm, padding: `${1.8 * mm}px 0`, borderBottom: `1px solid ${item.colors.rule?.value ?? `${c.ink}22`}` }}>
        <div>
          <div style={{ fontWeight: 600 }}>{name}</div>
          <Para lines={1} last={70} gap={0.3} />
        </div>
        <div style={{ fontWeight: 600, textAlign: "right" }}>{price}</div>
      </div>
    ));
  const column = (heading: string, rows: [string, string][]) => (
    <div>
      {group && <div {...c.hit(group)} style={{ ...c.of(group), paddingBottom: 1.4 * mm, borderBottom: `1.5px solid ${group.colors.rule?.value ?? c.ink}`, marginBottom: 1 * mm }}>{heading}</div>}
      {items(rows)}
    </div>
  );
  return (
    <>
      {title && (
        <div {...c.hit(title)} style={{ ...c.of(title), display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 6 * mm }}>
          <div>
            {c.doc.document.label.split("/")[0].trim()}
            <div style={{ ...c.role("small"), opacity: 0.7, marginTop: 1.2 * mm }}>Valid from 1 January 2027</div>
          </div>
          <Mark c={c} on={c.bg} h={11 * mm} />
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 9 * mm, marginTop: 9 * mm }}>
        <div style={{ display: "grid", gap: 7 * mm, alignContent: "start" }}>
          {column("First group", [["Item one", "12.00"], ["Item two", "18.50"], ["Item three", "24.00"], ["Item four", "9.80"], ["Item five", "15.00"]])}
          {column("Second group", [["Item six", "32.00"], ["Item seven", "45.00"], ["Item eight", "27.50"], ["Item nine", "39.00"], ["Item ten", "22.00"]])}
        </div>
        <div style={{ display: "grid", gap: 7 * mm, alignContent: "start" }}>
          {column("Third group", [["Item eleven", "14.00"], ["Item twelve", "16.00"], ["Item thirteen", "21.00"], ["Item fourteen", "19.50"]])}
          {highlight && (
            <div {...c.hit(highlight)} style={{ ...c.of(highlight), background: c.fill(highlight), padding: `${4 * mm}px ${4.5 * mm}px`, borderRadius: 1.6 * mm }}>
              <div style={{ fontWeight: 700 }}>New this season</div>
              <Para lines={2} last={60} gap={0.4} />
            </div>
          )}
          {column("Fourth group", [["Item fifteen", "38.00"], ["Item sixteen", "52.00"], ["Item seventeen", "44.00"], ["Item eighteen", "61.00"]])}
        </div>
      </div>
      {note && <div {...c.hit(note)} style={{ ...c.of(note), marginTop: 7 * mm, opacity: 0.75 }}>All prices in EUR, excluding VAT. Conditions and validity stand here.</div>}
      {footer && (
        <div {...c.hit(footer)} style={{ ...c.of(footer), marginTop: "auto", display: "flex", justifyContent: "space-between", opacity: 0.75 }}>
          <span>{c.name} · legal entity</span>
          <span>www.example.com</span>
          <span>1</span>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------- screen formats: e-mail, on-screen document, social post

function Email({ c }: { c: Ctx }) {
  const g = c.get;
  const u = c.u;
  const all = ["header", "headline", "body", "button", "signature", "legal"].map(g);
  // "E-mail signature" is an everyday mail: no banner, no headline, no button, only the text and how it ends
  const plain = /signature/i.test(c.doc.document.label);
  const [header, headline, body, button, signature, legal] = plain ? [undefined, undefined, all[2], undefined, all[4], all[5]] : all;
  const small = c.role("small");
  return (
    <>
      <div style={{ ...small, display: "grid", gridTemplateColumns: "auto 1fr", gap: `${u * 0.15}px ${u * 0.8}px`, paddingBottom: u * 0.9, marginBottom: u * 1.1, borderBottom: `1px solid ${c.ink}26` }}>
        <span style={{ opacity: 0.55 }}>From</span>
        <span>Jane Smith · {c.name}</span>
        <span style={{ opacity: 0.55 }}>Subject</span>
        <span style={{ fontWeight: 700 }}>{plain ? "Your question from this morning" : "News for you this month"}</span>
      </div>
      {header && (
        <div style={{ paddingBottom: u }}>
          <Mark c={c} on={c.bg} h={u * 2.2} />
        </div>
      )}
      {headline && <div {...c.hit(headline)} style={{ ...c.of(headline), marginTop: u * 0.6 }}>One line that says what this is about</div>}
      {body && (
        <div {...c.hit(body)} style={{ ...c.of(body), marginTop: u }}>
          <div>Hello Jane,</div>
          <Para lines={3} last={52} />
          <Para lines={plain ? 4 : 2} last={74} />
        </div>
      )}
      {button && (
        <div style={{ marginTop: u * 1.4 }}>
          <span {...c.hit(button)} style={{ ...c.of(button), display: "inline-block", background: c.fill(button), fontWeight: 700, padding: `${u * 0.7}px ${u * 1.5}px`, borderRadius: u * 0.4 }}>One clear action</span>
        </div>
      )}
      {body && (
        <div {...c.hit(body)} style={{ ...c.of(body), marginTop: u * 1.4 }}>
          <div>Kind regards</div>
        </div>
      )}
      {signature && (
        <div {...c.hit(signature)} style={{ ...c.of(signature), marginTop: u * 1.2, paddingTop: u, borderTop: `1px solid ${signature.colors.rule?.value ?? `${c.ink}30`}`, display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: u }}>
          <div>
            <div style={{ fontWeight: 700, color: c.ink }}>Jane Smith</div>
            <div>Role or team</div>
            <div>{c.name}</div>
            <div>+00 000 000000 · www.example.com</div>
          </div>
          <Mark c={c} on={c.bg} h={u * 1.9} />
        </div>
      )}
      {legal && <div {...c.hit(legal)} style={{ ...c.of(legal), marginTop: u * 1.4, opacity: 0.7 }}>{c.name} · legal entity · register court and number · managing directors</div>}
    </>
  );
}

function ScreenDoc({ c }: { c: Ctx }) {
  const g = c.get;
  const u = c.u;
  const [header, title, lead, heading, body, card, link, footer] = ["header", "title", "lead", "section-heading", "body", "card", "link", "footer"].map(g);
  return (
    <>
      {header && (
        <div {...c.hit(header)} style={{ ...c.of(header), display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <Mark c={c} on={c.bg} h={u * 2} />
          <span style={{ opacity: 0.7 }}>{c.doc.document.label.split("/")[0].trim()}</span>
        </div>
      )}
      {title && (
        <div {...c.hit(title)} style={{ ...c.of(title), marginTop: u * 3 }}>
          A title in one line
          <div style={{ ...c.role("small"), opacity: 0.7, marginTop: u * 0.4 }}>28 November 2026 · Version 1.0</div>
        </div>
      )}
      {lead && (
        <div {...c.hit(lead)} style={{ ...c.of(lead), marginTop: u * 1.4 }}>
          <Para lines={2} last={60} gap={0} />
        </div>
      )}
      {heading && <div {...c.hit(heading)} style={{ ...c.of(heading), marginTop: u * 2.4 }}>Section heading</div>}
      {body && (
        <div {...c.hit(body)} style={c.of(body)}>
          <Para lines={4} last={46} gap={0.7} />
        </div>
      )}
      {card && (
        <div {...c.hit(card)} style={{ ...c.of(card), background: c.fill(card), marginTop: u * 1.6, padding: u * 1.3, borderRadius: u * 0.5, display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: u }}>
          {[["128", "a result"], ["94 %", "a metric"], ["12", "open items"]].map(([n, label]) => (
            <div key={n}>
              <div style={{ ...c.role("h1", card.colors.text?.value) }}>{n}</div>
              <div style={{ opacity: 0.75 }}>{label}</div>
            </div>
          ))}
        </div>
      )}
      {heading && <div {...c.hit(heading)} style={{ ...c.of(heading), marginTop: u * 2.4 }}>Next section</div>}
      {body && (
        <div {...c.hit(body)} style={c.of(body)}>
          <Para lines={3} last={66} gap={0.7} />
        </div>
      )}
      {link && <div {...c.hit(link)} style={{ ...c.of(link), marginTop: u * 1.4, textDecoration: "underline", textUnderlineOffset: "0.2em", fontWeight: 600 }}>One action →</div>}
      {footer && (
        <div {...c.hit(footer)} style={{ ...c.of(footer), marginTop: "auto", paddingTop: u, display: "flex", justifyContent: "space-between", opacity: 0.75 }}>
          <span>{c.name} · legal entity</span>
          <span>hello@example.com</span>
        </div>
      )}
    </>
  );
}

/** A post or a poster: the brand colour edge to edge, a few large words, the logo with its clear space. */
function Poster({ c, ids }: { c: Ctx; ids: { fill: string; headline: string; second: string; logo: string } }) {
  const g = c.get;
  const [fillBlock, headline, second, logoBlock] = [ids.fill, ids.headline, ids.second, ids.logo].map(g);
  const on = c.fill(fillBlock) ?? c.bg;
  const big = headline ? px(headline.typography.size) : c.u * 4;
  return (
    <div style={{ position: "absolute", inset: 0, background: on, padding: "inherit", display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
      <div>
        {headline && <div {...c.hit(headline)} style={{ ...c.of(headline), color: headline.colors.text?.value }}>A few large words that carry it</div>}
        {second && <div {...c.hit(second)} style={{ ...c.of(second), marginTop: big * 0.4, opacity: 0.9 }}>One line, a date or a place</div>}
      </div>
      {logoBlock && (
        <div style={{ display: "flex", justifyContent: /right/.test(c.doc.logo?.position ?? "") ? "flex-end" : "flex-start" }}>
          <Mark c={c} on={on} h={big * 0.7} />
        </div>
      )}
    </div>
  );
}

/** What a small format carries, by what it is called: a card names a person, a tag a product and its price. */
function smallWords(label: string, company: string): { main: string; big: string | null; details: string[]; fine: string } {
  if (/voucher|gift|coupon|ticket/i.test(label)) return { main: "Gift voucher", big: "50 €", details: ["Code 0000-0000-0000", "Valid until 31 December 2027"], fine: `${company} · not redeemable for cash` };
  if (/price|\btag\b|label|packag/i.test(label)) return { main: "Product name", big: "49.95 €", details: ["Size M · colour or material", "Art. no. 000 000"], fine: "Price includes VAT" };
  return { main: "Jane Smith", big: null, details: ["Role or team", "+00 000 000000 · hello@example.com"], fine: `${company} · 1 Sample Street · 12345 Sample City` };
}

/** The front of a card, a tag or a voucher: the logo alone on the brand colour. */
function SmallFront({ c }: { c: Ctx }) {
  const front = c.get("front");
  return (
    <div {...c.hit(front)} style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
      <Mark c={c} on={c.fill(front) ?? c.bg} h={13 * c.mm} />
    </div>
  );
}

/** The back: one name, product or value, then a few details and the fine print. */
function SmallBack({ c }: { c: Ctx }) {
  const mm = c.mm;
  const [name, details, fine] = ["name", "details", "fine-print"].map(c.get);
  const words = smallWords(c.doc.document.label, c.name);
  const lead = c.doc.colors.primary?.value;
  return (
    <>
      {name && (
        <div {...c.hit(name)} style={{ ...c.of(name), display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 3 * mm }}>
          <span>{words.main}</span>
          {words.big && <span style={{ color: lead && !isLight(lead) ? lead : undefined, whiteSpace: "nowrap" }}>{words.big}</span>}
        </div>
      )}
      <div style={{ marginTop: "auto" }}>
        {details && (
          <div {...c.hit(details)} style={c.of(details)}>
            {words.details.map((line) => (
              <div key={line}>{line}</div>
            ))}
          </div>
        )}
        {fine && <div {...c.hit(fine)} style={{ ...c.of(fine), marginTop: 1.6 * mm, opacity: 0.7 }}>{words.fine}</div>}
      </div>
    </>
  );
}

// ------------------------------------------------------------------------------- deck: one slide per kind of slide

function Slide({ c, b, footer }: { c: Ctx; b: DsBlock; footer: DsBlock | undefined }) {
  const u = c.u;
  const on = c.fill(b) ?? c.bg;
  const text = b.colors.text?.value ?? c.ink;
  const body = (color = text) => c.role("body", color);
  const filled = !!c.fill(b);
  let inner: ReactNode;
  if (/title-slide/.test(b.id))
    inner = (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", height: "100%" }}>
        <Mark c={c} on={on} h={u * 2.6} />
        <div>
          <div style={c.of(b)}>{c.doc.document.label.split("/")[0].trim()}</div>
          <div style={{ ...c.role("lead", text), opacity: 0.85, marginTop: u * 0.6 }}>A subtitle in one line · 28 November 2026</div>
        </div>
      </div>
    );
  else if (/section/.test(b.id))
    inner = (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", height: "100%" }}>
        <div style={{ ...c.role("lead", text), opacity: 0.7 }}>02</div>
        <div style={c.of(b)}>Section name</div>
      </div>
    );
  else if (/content/.test(b.id))
    inner = (
      <>
        <div style={c.role("h1", text)}>The headline says the point of the slide</div>
        <div style={{ ...c.of(b), marginTop: u * 1.4, display: "grid", gap: u * 0.8 }}>
          {["First point, in one line", "Second point, as short as the first", "Third point", "Fourth point at most"].map((point) => (
            <div key={point} style={{ display: "flex", gap: u * 0.7, alignItems: "baseline" }}>
              <span style={{ width: u * 0.42, height: u * 0.42, borderRadius: "50%", background: c.doc.colors.primary?.value ?? text, flex: "none", transform: "translateY(-0.1em)" }} />
              {point}
            </div>
          ))}
        </div>
      </>
    );
  else if (/big-number/.test(b.id))
    inner = (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", height: "100%" }}>
        <div style={{ ...c.of(b), fontSize: px(b.typography.size) * 1.6, color: c.doc.colors.primary?.value && !isLight(c.doc.colors.primary.value) && !filled ? c.doc.colors.primary.value : text }}>87 %</div>
        <div style={{ ...c.role("lead", text), marginTop: u * 0.4 }}>what the number measures</div>
      </div>
    );
  else if (/quote/.test(b.id))
    inner = (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", height: "100%", maxWidth: "84%" }}>
        <div style={c.of(b)}>“A sentence someone said, set large enough to be read from the back.”</div>
        <div style={{ ...body(), opacity: 0.75, marginTop: u }}>Name, role, company</div>
      </div>
    );
  else if (/closing/.test(b.id))
    inner = (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", height: "100%" }}>
        <div style={c.of(b)}>The next step</div>
        <div style={{ ...body(), opacity: 0.85, marginTop: u * 0.7 }}>Jane Smith · hello@example.com · +00 000 000000</div>
      </div>
    );
  else
    inner = (
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", height: "100%" }}>
        <div style={c.of(b)}>{/headline/.test(b.id) ? "One statement, alone on the slide" : b.label}</div>
      </div>
    );
  return (
    <>
      <div style={{ flex: 1, minHeight: 0 }}>{inner}</div>
      {footer && !/title-slide|section|closing/.test(b.id) && (
        <div {...c.hit(footer)} style={{ ...c.of(footer), color: filled ? text : footer.colors.text?.value, display: "flex", justifyContent: "space-between", alignItems: "center", opacity: 0.85 }}>
          <Mark c={c} on={on} h={px(footer.typography.size) * 1.9} />
          <span>3</span>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------------------- anything else: the parts in their order

function Generic({ c }: { c: Ctx }) {
  return (
    <>
      {c.doc.blocks.map((b) => (
        <div key={b.id} {...c.hit(b)} style={{ ...c.of(b), background: c.fill(b), padding: c.fill(b) ? `${c.u * 0.7}px ${c.u}px` : 0, borderRadius: c.u * 0.3, marginTop: /footer|legal/.test(b.id) ? "auto" : c.u }}>
          {b.holds.some((h) => /logo/.test(h)) && <Mark c={c} on={c.fill(b) ?? c.bg} h={c.u * 2.4} />}
          {/^(title|h1|h2)$/.test(b.type_role) ? <div>{b.label}</div> : <Para lines={/body/.test(b.type_role) ? 3 : 1} gap={0} />}
        </div>
      ))}
    </>
  );
}

// ------------------------------------------------------------------------------- the picture

/** `pick`: makes the parts of the picture click and keyboard targets (card 6). Without it nothing in the picture reacts. */
export function DocPicture({ doc, width, pick }: { doc: DsDoc; width: number; pick?: Picking }) {
  const c = context(doc, width, pick);
  const kind = doc.document.archetype.id;
  const p = doc.document.page;

  if (kind === "slides") {
    const footer = doc.blocks.find((b) => /footer/.test(b.id));
    const cell = (width - 10) / 2;
    return (
      <div className="dp-grid" style={{ width }}>
        {doc.blocks
          .filter((b) => b !== footer)
          .map((b) => (
            <figure key={b.id}>
              <Sheet doc={doc} width={cell} background={c.fill(b) ?? c.bg} c={c} title={`Slide “${b.label}”`} blocks={[b, footer]}>
                <Slide c={c} b={b} footer={footer} />
              </Sheet>
              <figcaption>
                {b.label}
                {!b.required && <em> optional</em>}
              </figcaption>
            </figure>
          ))}
      </div>
    );
  }
  if (kind === "report") {
    const cover = c.get("cover");
    const cell = (width - 10) / 2;
    return (
      <div className="dp-grid" style={{ width }}>
        <figure>
          <Sheet doc={doc} width={cell} background={c.fill(cover) ?? c.bg} c={c} title="Cover" blocks={[cover]}>
            <ReportCover c={c} />
          </Sheet>
          <figcaption>Cover</figcaption>
        </figure>
        <figure>
          <Sheet doc={doc} width={cell} c={c} title="Inside page" blocks={doc.blocks.filter((b) => b !== cover)}>
            <ReportInside c={c} />
          </Sheet>
          <figcaption>Inside page</figcaption>
        </figure>
      </div>
    );
  }
  if (kind === "social" || kind === "large-format")
    return (
      <Sheet doc={doc} width={kind === "large-format" ? width * 0.8 : width} c={c}>
        <Poster c={c} ids={kind === "social" ? { fill: "background", headline: "headline", second: "sub-line", logo: "logo" } : { fill: "visual", headline: "headline", second: "details", logo: "logo" }} />
      </Sheet>
    );
  if (kind === "small-print") {
    const front = c.get("front");
    return (
      <div className="dp-grid one" style={{ width }}>
        <figure>
          <Sheet doc={doc} width={width} background={c.fill(front) ?? c.bg} c={c} title="Front" blocks={[front]}>
            <SmallFront c={c} />
          </Sheet>
          <figcaption>Front</figcaption>
        </figure>
        <figure>
          <Sheet doc={doc} width={width} c={c} title="Back" blocks={doc.blocks.filter((b) => b !== front)}>
            <SmallBack c={c} />
          </Sheet>
          <figcaption>Back</figcaption>
        </figure>
      </div>
    );
  }
  const w = px(p.width ?? 210, p.unit ?? "mm");
  if (kind === "email")
    return (
      <Sheet doc={doc} width={width} height={w * 1.04} c={c}>
        <Email c={c} />
      </Sheet>
    );
  if (kind === "screen-doc")
    return (
      <Sheet doc={doc} width={width} height={w * 0.88} pad={`${w * 0.05}px ${w * 0.14}px`} c={c}>
        <ScreenDoc c={c} />
      </Sheet>
    );
  return (
    <Sheet doc={doc} width={width} c={c}>
      {kind === "letter" ? <Letter c={c} /> : kind === "one-pager" ? <OnePager c={c} /> : kind === "agreement" ? <Agreement c={c} /> : kind === "form" ? <Form c={c} /> : kind === "list" ? <List c={c} /> : <Generic c={c} />}
    </Sheet>
  );
}
