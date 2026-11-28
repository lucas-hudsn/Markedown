"use client";

// Every design system at once: a true-to-scale picture of the document on the left, its facts in plain words
// on the right. The picture is drawn from the same JSON an agent reads (page, blocks, typography, colours);
// its words are placeholders that say what belongs in each part.

import { useEffect, useState } from "react";
import type { Session } from "@/lib/types";
import { DocPicture, fontOf, type DsDoc } from "./doc-picture";

type DsIndex = { brand_id: string; count: number; documents: { id: string; label: string; file: string; archetype: string; medium: string; format: string; has_example: boolean; drift_in_examples: number; ready: boolean }[] };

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
      <dt>Logo</dt>
      <dd>
        {doc.logo?.on_light || doc.logo?.on_dark ? (
          <>
            {doc.logo.position ? `${sentence(doc.logo.position)}, as on ${doc.logo.position_from}` : "No fixed place found in your documents"}
            {" · "}taken from {(doc.logo.on_light ?? doc.logo.on_dark)!.source}
            {doc.logo.on_dark ? ` · a version for dark backgrounds from ${doc.logo.on_dark.source}` : " · no version for dark backgrounds found"}
          </>
        ) : (
          "No logo found in your sources yet"
        )}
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
  const [md, setMd] = useState<{ id: string; text: string } | null>(null);
  const sid = encodeURIComponent(session.id);
  const base = `/api/design-systems?sessionId=${sid}`;
  const mdBase = `/api/design-md?sessionId=${sid}`;
  const showMd = async (id: string) => {
    if (md?.id === id) return setMd(null);
    const res = await fetch(`${mdBase}&doc=${encodeURIComponent(id)}`);
    setMd({ id, text: res.ok ? await res.text() : "Could not build this DESIGN.md." });
  };

  useEffect(() => {
    let alive = true;
    fetch(`/api/design-systems?sessionId=${encodeURIComponent(session.id)}&all=1`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => alive && d && setData(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [session.id, session.updated_at]);

  if (!data) return <p className="hint">Drawing your documents …</p>;
  const logoFile = session.files.find((f) => f.logo);
  const logo = logoFile?.logo ? `/api/file?sessionId=${session.id}&name=${logoFile.logo.image}` : null;
  const { index, documents } = data;

  return (
    <>
      <p className="sub first">
        One design per document on your plan. Each picture is drawn to scale from that design: your typefaces, your colours, your logo where your own documents carry it. Where you
        showed an example of the document, its first page stands under the picture to compare. Typefaces that are not installed on this computer show in a stand-in.
      </p>
      <div className="dsg">
        {index.documents.map((d) => {
          const doc = documents[d.id];
          if (!doc) return null;
          const own = doc.examples.flatMap((e) => (e.page_images ?? []).slice(0, 1).map((src) => ({ src, source: e.source }))).slice(0, 3);
          return (
            <article className="dsg-item" key={d.id}>
              <div className="dsg-picture">
                <DocPicture doc={doc} width={336} />
                <p className="dsg-caption">Drawn from this design. The words are sample words.</p>
                {own.length > 0 && (
                  <div className="dsg-own">
                    <p>Your own {own.length === 1 ? "example" : "examples"}, to compare</p>
                    <div>
                      {own.map((o) => (
                        <figure key={o.src} title={o.source}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={o.src} alt={`Your own document: ${o.source}`} />
                          <figcaption>{o.source}</figcaption>
                        </figure>
                      ))}
                    </div>
                  </div>
                )}
              </div>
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
                <div className="row">
                  <a className="button" href={`${mdBase}&doc=${encodeURIComponent(d.id)}&download=1`}>
                    Download DESIGN.md
                  </a>
                  <button type="button" onClick={() => showMd(d.id)}>
                    {md?.id === d.id ? "Hide DESIGN.md" : "Show DESIGN.md"}
                  </button>
                </div>
              </div>
              {json === d.id && <pre className="json dsg-json">{JSON.stringify(doc, null, 2)}</pre>}
              {md?.id === d.id && <pre className="json dsg-json">{md.text}</pre>}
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
