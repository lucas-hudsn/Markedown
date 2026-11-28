"use client";

// Every design system at once: a true-to-scale picture of the document on the left, its facts in plain words
// on the right. The picture is drawn from the same JSON an agent reads (page, blocks, typography, colours);
// its words are placeholders that say what belongs in each part.

import { useEffect, useState } from "react";
import type { Session } from "@/lib/types";

type DsColor = { role?: string; token: string | null; value: string; name?: string | null; status?: string; computed?: string };
type DsType = { font: string; size: string; weight: number; line_height: number; source?: string };
type DsBlock = { id: string; label: string; required: boolean; holds: string[]; type_role: string; typography: DsType; colors: Record<string, DsColor>; contrast: { pair: string; ratio: number; needs: number; passes: boolean }[] };
type DsPage = { format?: string; width?: number; height?: number | null; unit?: string; orientation?: string; margins?: Record<string, number>; columns?: number };
type DsDoc = {
  document: { id: string; label: string; why?: string; archetype: { id: string; label: string }; medium: string; page: DsPage };
  colors: Record<string, DsColor>;
  typography: { unit: string; body_size: string; roles: Record<string, DsType> };
  blocks: DsBlock[];
  rules: { brand: { id: string; statement: string }[]; avoid: { colors: string[]; fonts: string[] }; format_guidance: string[] };
  examples: { source: string; drift: { what: string; expected: string; found: string }[] }[];
  status: { ready: boolean; notes: string[]; open_questions: string[] };
};
type DsIndex = { brand_id: string; count: number; documents: { id: string; label: string; file: string; archetype: string; medium: string; format: string; has_example: boolean; drift_in_examples: number; ready: boolean }[] };

const MM = 96 / 25.4;
const PT = 96 / 72;
/** A length of the design system in CSS pixels at full size. */
const px = (size: string | number, unit = "px") => {
  const n = typeof size === "number" ? size : parseFloat(size);
  const u = typeof size === "number" ? unit : (/[a-z]+$/.exec(size)?.[0] ?? unit);
  return n * (u === "mm" ? MM : u === "pt" ? PT : u === "in" ? 96 : 1);
};
const fontOf = (name: string) => `"${name.replace(/["\\]/g, "")}", system-ui, sans-serif`;
const WEIGHT: Record<number, string> = { 300: "light", 400: "regular", 500: "medium", 600: "semibold", 700: "bold", 800: "extra bold" };
const ROLE: Record<string, string> = { title: "Title", h1: "Headline", h2: "Sub-headline", lead: "Lead", body: "Body", small: "Small", caption: "Caption" };
const COLOUR: Record<string, string> = { primary: "Primary", secondary: "Secondary", accent: "Accent", background: "Background", surface: "Surface", text: "Text", "on-primary": "Text on primary", "on-accent": "Text on accent" };
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Where a value comes from, in words a brand owner reads: never a status word from the file. */
const STATUS: Record<string, string> = {
  confirmed: "confirmed by you",
  declared: "stated in your sources",
  measured: "measured in your files",
  open_question: "your sources disagree: waiting for your answer",
  question: "needs your call",
  conflict: "your files disagree",
  flexible: "you said both are fine",
  accident: "a stray value",
  css_variable: "named in your website's stylesheet",
  brand_scan: "read by Firecrawl's brand scan only",
  palette_order: "the colour listed after your primary",
  derived: "worked out from your other values",
  picked_by_model: "picked by a local model, not confirmed",
};
/** "fallback: no surface found, using color.background" → "no surface found, using the background colour". */
const plain = (status: string | undefined) =>
  !status
    ? ""
    : (STATUS[status] ??
      status
        .replace(/^(fallback|computed): /, "")
        .replace(/color\.([a-z-]+)/g, "the $1 colour")
        .replace(/_/g, " "));

// ------------------------------------------------------------------------------- the picture

const Greek = ({ lines, widths = [96, 100, 88, 62] }: { lines: number; widths?: number[] }) => (
  <>
    {Array.from({ length: lines }, (_, i) => (
      <span key={i} className="dsg-greek" style={{ width: `${widths[i % widths.length]}%` }} />
    ))}
  </>
);

function Logo({ src, height }: { src: string | null; height: number }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" style={{ height, maxWidth: height * 5, objectFit: "contain", display: "block" }} />
  ) : (
    <span className="dsg-logo-box" style={{ height, width: height * 2.6, fontSize: height * 0.36 }}>
      logo
    </span>
  );
}

function type(t: DsType, color?: string): React.CSSProperties {
  return { fontFamily: fontOf(t.font), fontSize: px(t.size), fontWeight: t.weight, lineHeight: t.line_height, color };
}

/** One part of a page-like document, in its own typeface, size and colours. */
function Block({ b, doc, logo }: { b: DsBlock; doc: DsDoc; logo: string | null }) {
  const size = px(b.typography.size);
  const fill = b.colors.fill?.value;
  const rule = b.colors.rule?.value;
  const headline = /^(title|h1|h2)$/.test(b.type_role);
  const isSubject = /subject|^title$|cover|hero|headline/.test(b.id);
  const hasLogo = b.holds.some((h) => /logo/i.test(h));
  const style: React.CSSProperties = {
    ...type(b.typography, b.colors.text?.value),
    background: fill,
    padding: fill ? `${size * 0.7}px ${size * 0.9}px` : undefined,
    borderRadius: fill ? size * 0.25 : undefined,
    borderTop: !fill && rule && !b.colors.header_fill ? `1px solid ${rule}` : undefined,
    paddingTop: !fill && rule && !b.colors.header_fill ? size * 0.5 : undefined,
    marginTop: /footer|legal/.test(b.id) ? "auto" : undefined,
  };

  if (b.colors.header_fill) {
    const cols = b.holds.slice(0, 5);
    return (
      <div className="dsg-block" style={{ ...style, padding: 0 }}>
        <div className="dsg-table" style={{ gridTemplateColumns: cols.map((_, i) => (i === 1 ? "3fr" : "1fr")).join(" ") }}>
          {cols.map((h) => (
            <span key={h} style={{ background: b.colors.header_fill!.value, color: b.colors.header_text?.value, padding: `${size * 0.35}px ${size * 0.5}px`, fontWeight: 700 }}>
              {sentence(h)}
            </span>
          ))}
          {[0, 1, 2].flatMap((row) =>
            cols.map((h, i) => (
              <span key={`${row}-${h}`} style={{ padding: `${size * 0.4}px ${size * 0.5}px`, borderBottom: `1px solid ${rule ?? "currentColor"}` }}>
                <Greek lines={1} widths={[i === 1 ? 70 - row * 12 : 46]} />
              </span>
            )),
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="dsg-block" style={style}>
      {hasLogo && <Logo src={logo} height={Math.max(size * 2, 28)} />}
      {headline ? (
        <span>{isSubject ? doc.document.label : b.label}</span>
      ) : (
        <>
          <span>{b.holds.filter((h) => !/logo/i.test(h)).map(sentence).join(" · ")}</span>
          {/^(body|lead)$/.test(b.type_role) && <Greek lines={b.type_role === "body" ? 3 : 1} />}
        </>
      )}
    </div>
  );
}

/** A letter, a report, a one-pager, an e-mail: one page, the parts in their order. */
function PagePicture({ doc, logo, width }: { doc: DsDoc; logo: string | null; width: number }) {
  const p = doc.document.page;
  const unit = p.unit ?? "mm";
  const w = px(p.width ?? 210, unit);
  const h = p.height ? px(p.height, unit) : w * 1.25;
  const k = width / w;
  const m = p.margins ?? {};
  const pad = ["top", "right", "bottom", "left"].map((s) => `${px(m[s] ?? (unit === "mm" ? 20 : w * 0.06), unit)}px`).join(" ");
  const gap = px(doc.typography.body_size) * 1.1;
  return (
    <div className="dsg-frame" style={{ width, height: h * k }}>
      <div className="dsg-page" style={{ width: w, height: h, transform: `scale(${k})`, background: doc.colors.background?.value ?? "#FFFFFF", color: doc.colors.text?.value, padding: pad, gap }}>
        {doc.blocks.map((b) => (
          <Block key={b.id} b={b} doc={doc} logo={logo} />
        ))}
      </div>
    </div>
  );
}

/** A deck: one small slide per kind of slide the design system defines. */
function SlidesPicture({ doc, logo, width }: { doc: DsDoc; logo: string | null; width: number }) {
  const p = doc.document.page;
  const w = px(p.width ?? 1920, p.unit ?? "px");
  const h = px(p.height ?? 1080, p.unit ?? "px");
  const cell = (width - 8) / 2;
  const k = cell / w;
  const footer = doc.blocks.find((b) => /footer/.test(b.id));
  const body = doc.typography.roles.body;
  return (
    <div className="dsg-slides">
      {doc.blocks
        .filter((b) => b !== footer)
        .map((b) => (
          <figure key={b.id} title={b.holds.join(" · ")}>
            <div className="dsg-frame" style={{ width: cell, height: h * k }}>
              <div className="dsg-page dsg-slide" style={{ width: w, height: h, transform: `scale(${k})`, background: b.colors.fill?.value ?? doc.colors.background?.value ?? "#FFFFFF", padding: w * 0.07 }}>
                <span style={type(b.typography, b.colors.text?.value)}>{/title-slide/.test(b.id) ? doc.document.label : b.label}</span>
                {b.holds.length > 1 && body && <span style={{ ...type(body, b.colors.text?.value), opacity: 0.85, marginTop: px(body.size) * 0.6 }}>{b.holds.slice(1).map(sentence).join(" · ")}</span>}
                {footer && (
                  <span className="dsg-slide-foot" style={type(footer.typography, b.colors.fill ? b.colors.text?.value : footer.colors.text?.value)}>
                    <Logo src={logo} height={px(footer.typography.size) * 1.8} />
                    <span>1</span>
                  </span>
                )}
              </div>
            </div>
            <figcaption>
              {b.label}
              {!b.required && <em> optional</em>}
            </figcaption>
          </figure>
        ))}
    </div>
  );
}

// ------------------------------------------------------------------------------- the facts

function Facts({ doc }: { doc: DsDoc }) {
  const p = doc.document.page;
  const roles = Object.entries(doc.typography.roles);
  const colours = Object.entries(doc.colors).filter(([role]) => COLOUR[role]);
  const pairs = doc.blocks.flatMap((b) => b.contrast.map((c) => ({ ...c, block: b.label })));
  const failing = pairs.filter((c) => !c.passes);
  const drift = doc.examples.flatMap((e) => e.drift.map((x) => ({ ...x, source: e.source })));
  return (
    <dl className="facts dsg-list">
      <dt>Format</dt>
      <dd>
        {[p.format, p.orientation, p.width && p.height ? `${p.width} × ${p.height} ${p.unit}` : p.width ? `${p.width} ${p.unit} wide` : null, p.columns && p.columns > 1 ? `${p.columns} columns` : null, `for ${doc.document.medium}`]
          .filter(Boolean)
          .join(" · ")}
      </dd>
      <dt>Typefaces</dt>
      <dd>
        {roles.map(([role, t]) => (
          <span className="dsg-typeline" key={role} title={t.source}>
            <b style={{ fontFamily: fontOf(t.font), fontWeight: t.weight }}>{ROLE[role] ?? role}</b>
            {t.font} · {t.size} · {WEIGHT[t.weight] ?? t.weight}
          </span>
        ))}
      </dd>
      <dt>Colours</dt>
      <dd>
        {colours.map(([role, c]) => (
          <span className="dsg-colorline" key={role}>
            <i style={{ background: c.value }} />
            <b>{COLOUR[role]}</b>
            {c.name ? `${c.name} · ` : ""}
            <code>{c.value}</code>
            <em>{plain(c.status)}</em>
          </span>
        ))}
      </dd>
      <dt>Readability</dt>
      <dd className={failing.length ? "bad" : ""}>
        {failing.length
          ? failing.map((c) => `${sentence(c.pair)} in “${c.block}” is ${c.ratio}:1 and needs ${c.needs}:1`).join(" · ")
          : `All ${pairs.length} text and background pairs are readable.`}
      </dd>
      <dt>Parts</dt>
      <dd>
        {doc.blocks.map((b) => (
          <span className={`sheet-chip ${b.required ? "" : "soft"}`} key={b.id} title={`Holds: ${b.holds.join(", ")}`}>
            {b.label}
            {!b.required && " (optional)"}
          </span>
        ))}
      </dd>
      {doc.rules.format_guidance.length > 0 && (
        <>
          <dt>Good practice</dt>
          <dd>
            <ul>
              {doc.rules.format_guidance.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          </dd>
        </>
      )}
      {drift.length > 0 && (
        <>
          <dt>Your example differs</dt>
          <dd className="bad">{drift.map((x) => `${sentence(x.what)}: ${x.found} instead of ${x.expected} (${x.source})`).join(" · ")}</dd>
        </>
      )}
      {doc.status.notes.length > 0 && (
        <>
          <dt>Worth knowing</dt>
          <dd>
            <ul>
              {doc.status.notes.map((n) => (
                <li key={n}>{sentence(plain(n))}</li>
              ))}
            </ul>
          </dd>
        </>
      )}
    </dl>
  );
}

// ------------------------------------------------------------------------------- the gallery

export function DesignGallery({ session, path }: { session: Session; path?: string | null }) {
  const [data, setData] = useState<{ index: DsIndex; documents: Record<string, DsDoc> } | null>(null);
  const [json, setJson] = useState<string | null>(null);
  const base = `/api/design-systems?sessionId=${session.id}`;

  useEffect(() => {
    let alive = true;
    fetch(`${base}&all=1`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => alive && d && setData(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [base, session.updated_at]);

  if (!data) return <p className="hint">Drawing your documents …</p>;
  const logoFile = session.files.find((f) => f.logo);
  const logo = logoFile?.logo ? `/api/file?sessionId=${session.id}&name=${logoFile.logo.image}` : null;
  const { index, documents } = data;

  return (
    <>
      <p className="sub first">
        One design per document on your plan. Each picture is drawn to scale from that design, in your typefaces and colours; the words in it say what belongs in each part.
        Typefaces that are not installed on this computer show in a stand-in.
      </p>
      <div className="dsg">
        {index.documents.map((d) => {
          const doc = documents[d.id];
          if (!doc) return null;
          const slides = doc.document.archetype.id === "slides";
          return (
            <article className="dsg-item" key={d.id}>
              <div className="dsg-picture">{slides ? <SlidesPicture doc={doc} logo={logo} width={320} /> : <PagePicture doc={doc} logo={logo} width={300} />}</div>
              <div className="dsg-facts">
                <header>
                  <h3>{d.label}</h3>
                  <span className={`status ${d.ready ? "confirmed" : "question"}`}>{d.ready ? "ready to use" : "needs a look"}</span>
                  {d.has_example && <span className="seen">you showed an example</span>}
                  {d.drift_in_examples > 0 && <span className="drift">{d.drift_in_examples} {d.drift_in_examples === 1 ? "difference" : "differences"} in your example</span>}
                </header>
                {doc.document.why && <p className="dsg-why">{doc.document.why}</p>}
                <Facts doc={doc} />
                <div className="row">
                  <a className="button" href={`${base}&doc=${d.id}&download=1`}>
                    Download {d.file}
                  </a>
                  <button type="button" onClick={() => setJson(json === d.id ? null : d.id)}>
                    {json === d.id ? "Hide the file" : "Show the file (JSON)"}
                  </button>
                </div>
              </div>
              {json === d.id && <pre className="json dsg-json">{JSON.stringify(doc, null, 2)}</pre>}
            </article>
          );
        })}
      </div>
      <div className="row">
        <a className="button primary" href={`${base}&all=1&download=1`}>
          Download all {index.count} in one file
        </a>
        <a className="button" href={`${base}&download=1`}>
          Index
        </a>
        {path && (
          <span className="hint inline">
            Written to {path}/{index.brand_id}/ after every step.
          </span>
        )}
      </div>
    </>
  );
}
