"use client";

// Every design system at once: a true-to-scale picture of the document on the left, its facts in plain words
// on the right. The picture is drawn from the same JSON an agent reads (page, blocks, typography, colours);
// its words are placeholders that say what belongs in each part.
//
// The picture is also where the owner changes a design: a click on a part of it (or on a line of the facts)
// opens the values the sources show for that part, and a pick swaps one in for that document. The pick is
// saved on the session by the server, which rebuilds the design; until its answer is here the picture shows
// the swapped value as a preview.

import { useEffect, useState } from "react";
import { ALL_DOCUMENTS, previewDoc, slotHasChoice, targetHasChoice, targetName, type Alternative, type PickerDoc, type PickTarget } from "@/lib/design-overrides";
import type { DesignSlot, Session } from "@/lib/types";
import { DocPicture, fontOf, type DsDoc, type Picking } from "./doc-picture";
import { ElementPicker } from "./element-picker";
import { ChevronDown, Download, Pencil, Undo2 } from "./icons";

type DsIndex = { brand_id: string; count: number; documents: { id: string; label: string; file: string; archetype: string; medium: string; format: string; has_example: boolean; drift_in_examples: number; ready: boolean; chosen?: number }[] };
/** What card 6 sends to change a design: one pick, one pick taken back (value null), or all picks of a document taken back. */
export type DesignChoiceRequest = { doc: string; slot?: DesignSlot; value?: string | null; reset?: true };

const WEIGHT: Record<number, string> = { 300: "light", 400: "regular", 500: "medium", 600: "semibold", 700: "bold", 800: "extra bold" };
const ROLE: Record<string, string> = { title: "Title", h1: "Headline", h2: "Sub-headline", lead: "Lead", body: "Body", small: "Small", caption: "Caption" };
const COLOUR: Record<string, string> = { primary: "Primary", secondary: "Secondary", accent: "Accent", background: "Background", surface: "Surface", text: "Text", "on-primary": "Text on primary", "on-accent": "Text on accent" };
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Where a value comes from, in words a brand owner reads: never a status word from the file. */
const STATUS: Record<string, string> = {
  confirmed: "confirmed by you",
  declared: "stated in your sources",
  measured: "measured in your files",
  social_only: "seen only in pictures of your Instagram posts, approximate",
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
  chosen: "chosen by you",
  not_found: "not found in your sources",
};
/** "fallback: no surface found, using color.background" → "no surface found, using the background colour". */
const plain = (status: string | undefined) =>
  !status
    ? ""
    : (STATUS[status] ??
      status
        .replace(/^(fallback|computed|default): /, "")
        .replace(/color\.([a-z-]+)/g, "the $1 colour")
        .replace(/_/g, " "));

// ------------------------------------------------------------------------------- the facts

/** The colour of a status dot: the same mapping as the pills elsewhere (green confirmed, yellow open, blue flexible). */
const tone = (status: string | undefined) =>
  status === "confirmed" ? "ok" : status === "open_question" || status === "question" || status === "conflict" ? "attn" : status === "flexible" ? "flex" : "";

const HEADING_ROLES = ["title", "h1", "h2"];

/** `info` and `open`: what can be picked for this document, and how to open the picker on a line. Without them the facts are text only. */
function Facts({ doc, info, open }: { doc: DsDoc; info?: PickerDoc; open?: (target: PickTarget, anchor: HTMLElement) => void }) {
  // a line of the facts opens the same picker as the part of the picture it describes, if there is anything to pick
  const change = (target: PickTarget) => {
    if (!info || !open || !targetHasChoice(info, target)) return null;
    return (
      <button type="button" className="link dsg-change" aria-label={targetName(info, target)} aria-haspopup="dialog" onClick={(e) => open(target, e.currentTarget)}>
        <Pencil size={12} />
        change
      </button>
    );
  };
  const fontSlot = (role: string): DesignSlot => (HEADING_ROLES.includes(role) ? "font.heading" : "font.body");
  const p = doc.document.page;
  const roles = Object.entries(doc.typography.roles);
  const colours = Object.entries(doc.colors).filter(([role]) => COLOUR[role]);
  const pairs = doc.blocks.flatMap((b) => b.contrast.map((c) => ({ ...c, block: b.label })));
  const failing = pairs.filter((c) => !c.passes);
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
            {/* one "change" per typeface, on the first line that is set in it */}
            {(role === "title" || role === "lead") && change({ kind: "slot", slot: fontSlot(role) })}
            {info?.slots[fontSlot(role)]?.chosen && <em>chosen by you for {info.slots[fontSlot(role)].chosen!.scope === "all" ? "all documents" : "this document"}</em>}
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
            {(doc.logo.on_light?.chosen || doc.logo.on_dark?.chosen) && " · chosen by you"} {change({ kind: "logo", on: "light" })}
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
            <span className="dsg-colorval">
              {c.name ? `${c.name} · ` : ""}
              <code>{c.value}</code>
            </span>
            {change({ kind: "slot", slot: `color.${role}` as DesignSlot })}
            <em className={c.chosen ? "st chosen" : `st ${tone(c.status)}`}>
              {c.chosen
                ? `chosen by you for ${c.chosen.scope === "all" ? "all documents" : "this document"}, in place of ${c.chosen.replaces.value || "nothing"} (${plain(c.chosen.replaces.status)})`
                : plain(c.status)}
            </em>
          </span>
        ))}
      </dd>
      <dt>Readability</dt>
      <dd className={failing.length ? "bad" : ""}>
        {failing.length
          ? failing.map((c) => `${sentence(c.pair)} in “${c.block}” is ${c.ratio}:1 and needs ${c.needs}:1`).join(" · ")
          : `All ${pairs.length} text and background pairs are readable.`}
      </dd>
    </dl>
  );
}

/** A value in running text: a colour shows as its swatch and code, like the colour lines of the facts; anything else stays words. */
function Value({ text }: { text: string }) {
  if (!/^#[0-9a-f]{3,8}$/i.test(text.trim())) return <>{text}</>;
  return (
    <span className="dsg-hex">
      <i style={{ background: text.trim() }} aria-hidden />
      <code>{text}</code>
    </span>
  );
}

/** The longer lists of a document (its parts, rules, good practice, what its example does differently): a band under the picture and the facts. */
function FactsMore({ doc }: { doc: DsDoc }) {
  const drift = doc.examples.flatMap((e) => e.drift.map((x) => ({ ...x, source: e.source })));
  const sources = [...new Set(drift.map((x) => x.source))];
  const oneSource = sources.length === 1 ? sources[0] : null;
  return (
    <dl className="facts dsg-list dsg-more">
      <div className="dsg-group">
        <dt>Parts</dt>
        <dd>
          {doc.blocks.map((b) => (
            <span className={`sheet-chip ${b.required ? "" : "soft"}`} key={b.id} title={`Holds: ${b.holds.join(", ")}`}>
              {b.label}
              {!b.required && <span className="opt-note"> (optional)</span>}
            </span>
          ))}
        </dd>
      </div>
      {doc.rules.brand.length > 0 && (
        <div className="dsg-group">
          <dt>Your rules</dt>
          {/* the brand's rules stand under every document alike: folded to their count, opened on demand */}
          <dd>
            <details className="dsg-rules">
              <summary>
                {doc.rules.brand.length} brand {doc.rules.brand.length === 1 ? "rule applies" : "rules apply"}
              </summary>
              <ul>
                {doc.rules.brand.map((r) => (
                  <li key={r.id}>{r.statement}</li>
                ))}
              </ul>
            </details>
          </dd>
        </div>
      )}
      {doc.rules.format_guidance.length > 0 && (
        <div className="dsg-group">
          <dt>Good practice</dt>
          <dd>
            <ul>
              {doc.rules.format_guidance.map((g) => (
                <li key={g}>{g}</li>
              ))}
            </ul>
          </dd>
        </div>
      )}
      {doc.status.notes.length > 0 && (
        <div className="dsg-group">
          <dt>Worth knowing</dt>
          <dd>
            <ul>
              {doc.status.notes.map((n) => (
                <li key={n}>{sentence(plain(n))}</li>
              ))}
            </ul>
          </dd>
        </div>
      )}
      {/* each difference on a row of its own, its source under it: a warning to look at, not an error */}
      {drift.length > 0 && (
        <div className="dsg-group dsg-drift">
          {/* one source for every difference: named once under the label instead of under each row */}
          <dt>
            Your example differs
            {oneSource && <span className="dsg-drift-src">({oneSource})</span>}
          </dt>
          <dd>
            <ul>
              {drift.map((x, i) => (
                <li key={i}>
                  {sentence(x.what)}: <Value text={x.found} /> instead of <Value text={x.expected} />
                  {!oneSource && <span className="dsg-drift-src"> ({x.source})</span>}
                </li>
              ))}
            </ul>
          </dd>
        </div>
      )}
    </dl>
  );
}

// ------------------------------------------------------------------------------- the gallery

/**
 * `onChoose`: saves a pick (or takes one back) and resolves true once the server has it. Without it the
 * gallery only shows: nothing in the pictures is clickable.
 */
export function DesignGallery({ session, path, onChoose, busy }: { session: Session; path?: string | null; onChoose?: (request: DesignChoiceRequest) => Promise<boolean>; /** another step of the page is running: no pick can be saved until it has finished */ busy?: boolean }) {
  const [data, setData] = useState<{ index: DsIndex; documents: Record<string, DsDoc>; picker?: Record<string, PickerDoc> } | null>(null);
  const [json, setJson] = useState<string | null>(null);
  // the picker that is open: on which part of which document, anchored to which element
  const [open, setOpen] = useState<{ doc: string; target: PickTarget; anchor: HTMLElement } | null>(null);
  // Between a click and the server's answer: the documents with the picked value swapped in, and the pick
  // itself. Both go when the rebuilt designs arrive, or when the save fails.
  const [preview, setPreview] = useState<Record<string, DsDoc>>({});
  const [pending, setPending] = useState<{ doc: string; slot: DesignSlot; value: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(0);
  // where the last pick was not saved (a document's id, or "*" for the line above the pictures): said right there,
  // because the page's own error line stands far above this card
  const [failed, setFailed] = useState<string | null>(null);
  const [md, setMd] = useState<{ id: string; text: string } | null>(null);
  const sid = encodeURIComponent(session.id);
  const base = `/api/design-systems?sessionId=${sid}`;
  const mdBase = `/api/design-md?sessionId=${sid}`;
  const showMd = async (id: string) => {
    if (md?.id === id) return setMd(null);
    const res = await fetch(`${mdBase}&doc=${encodeURIComponent(id)}`);
    setMd({ id, text: res.ok ? await res.text() : "Could not build this DESIGN.md." });
  };

  // the part whose picker is open keeps its outline for as long as the picker is open
  useEffect(() => {
    const el = open?.anchor;
    el?.classList.add("dp-open");
    return () => el?.classList.remove("dp-open");
  }, [open]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/design-systems?sessionId=${encodeURIComponent(session.id)}&all=1&picker=1`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive) return;
        if (d) {
          setData(d);
          // the server's rebuilt designs replace the preview
          setPreview({});
          setPending(null);
        }
        setSaving(false);
      })
      .catch(() => alive && setSaving(false));
    return () => {
      alive = false;
    };
    // `saved`: fetch again after every save, also if the session's timestamp did not move
  }, [session.id, session.updated_at, saved]);

  if (!data) return <p className="hint">Drawing your documents…</p>;
  const { index, documents, picker } = data;
  const canPick = !!onChoose && !!picker;

  /**
   * One pick at a time: the next one waits until this one is stored and the rebuilt designs are here, so that
   * no save overwrites another and every pick starts from what the server has.
   */
  const send = async (at: string, request: DesignChoiceRequest, swap?: { docs: string[]; slot: DesignSlot; alt: Alternative }) => {
    if (!onChoose || saving || busy) return;
    setSaving(true);
    setFailed(null);
    if (swap) {
      setPreview((now) => ({ ...now, ...Object.fromEntries(swap.docs.filter((id) => documents[id]).map((id) => [id, previewDoc(now[id] ?? documents[id], swap.slot, swap.alt)])) }));
      setPending({ doc: request.doc, slot: swap.slot, value: swap.alt.value });
    }
    if (await onChoose(request)) return setSaved((n) => n + 1); // the fetch that follows ends the saving
    // not saved: the picture goes back to what is stored (the page shows the error)
    setPreview({});
    setPending(null);
    setSaving(false);
    setFailed(at);
  };
  const notSaved = (
    <span className="dsg-failed" role="status">
      {" "}
      That pick was not saved. The reason is at the top of the page.
    </span>
  );
  const choose = (doc: string, slot: DesignSlot, alt: Alternative, scope: "document" | "all") =>
    send(doc, { doc: scope === "all" ? ALL_DOCUMENTS : doc, slot, value: alt.value }, { docs: scope === "all" ? index.documents.map((d) => d.id) : [doc], slot, alt });
  const reset = (doc: string, slot: DesignSlot, scope: "document" | "all") => {
    // back to the measured value: shown at once where the list has it
    const info = picker?.[doc]?.slots[slot];
    const measured = info?.alternatives.find((a) => a.measured_pick);
    // a document's own pick on top of a pick for all documents goes back to that pick, not to the measured value:
    // no preview then, the server's rebuilt design shows it
    const toShared = info?.chosen?.replaces.status === "chosen";
    return send(doc, { doc: scope === "all" ? ALL_DOCUMENTS : doc, slot, value: null }, measured && scope === "document" && !toShared ? { docs: [doc], slot, alt: measured } : undefined);
  };
  const forAll = Object.keys(session.design_overrides?.[ALL_DOCUMENTS] ?? {}).length;

  return (
    <>
      <p className="sub first">
        One design per document on your plan. Each picture is drawn to scale from that design: your typefaces, your colours, your logo where your own documents carry it. Where you
        showed an example of the document, its first page stands under the picture to compare. Typefaces that are not installed on this computer show in a stand-in.
      </p>
      {canPick && (
        <p className="sub">
          To change a design, click a part of its picture, or &ldquo;change&rdquo; next to a typeface, a colour or the logo. You get the other values found in your sources for that part and pick one for
          that document. A pick is recorded as your choice; what was measured for your brand stays as it is.
        </p>
      )}
      {canPick && forAll > 0 && (
        <p className="hint dsg-all">
          {forAll} {forAll === 1 ? "pick of yours applies" : "picks of yours apply"} to all documents.{" "}
          <button type="button" className="link xs" aria-disabled={saving || busy || undefined} onClick={() => send(ALL_DOCUMENTS, { doc: ALL_DOCUMENTS, reset: true })}>
            <Undo2 size={14} stroke={1.1} />
            Back to the measured {forAll === 1 ? "value" : "values"}
          </button>
          {failed === ALL_DOCUMENTS && notSaved}
        </p>
      )}
      <div className="dsg">
        {index.documents.map((d) => {
          const stored = documents[d.id];
          if (!stored) return null;
          const doc = preview[d.id] ?? stored;
          const info = canPick ? picker?.[d.id] : undefined;
          // Every part that offers a choice is a target. The sheet always is: where the sources show nothing else,
          // its picker says so instead of the picture pretending there is nothing to click.
          const pick: Picking | undefined = info
            ? {
                name: (target) => (target.kind === "sheet" || targetHasChoice(info, target) ? targetName(info, target) : null),
                open: (target, anchor) => setOpen({ doc: d.id, target, anchor }),
              }
            : undefined;
          const ownPicks = Object.keys(session.design_overrides?.[d.id] ?? {}).length;
          const chosen = info ? Object.values(info.slots).filter((s) => s.chosen).length : (d.chosen ?? 0);
          const here = open?.doc === d.id ? open : null;
          const own = doc.examples.flatMap((e) => (e.page_images ?? []).slice(0, 1).map((src) => ({ src, source: e.source }))).slice(0, 3);
          return (
            <article className="dsg-item" key={d.id}>
              {/* picture and facts side by side; the picture stays in view beside the facts, never over the band below */}
              <div className="dsg-main">
                <div className="dsg-picture">
                  <DocPicture doc={doc} width={336} pick={pick} />
                  <p className="dsg-caption">
                    Drawn from this design. The words are sample words.
                    {info && Object.values(info.slots).some(slotHasChoice) && (busy ? " Another step is running. You can pick again when it has finished." : " Click a part to change it.")}
                    {preview[d.id] && " Saving your pick…"}
                    {failed === d.id && notSaved}
                  </p>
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
                    {chosen > 0 && <span className="chosen">{chosen} chosen by you</span>}
                    {canPick && ownPicks > 0 && (
                      <button type="button" className="link" aria-disabled={saving || busy || undefined} onClick={() => send(d.id, { doc: d.id, reset: true })}>
                        <Undo2 size={14} stroke={1.1} />
                        Back to measured for this document
                      </button>
                    )}
                  </header>
                  {doc.document.why && <p className="dsg-why">{doc.document.why}</p>}
                  <Facts doc={doc} info={info} open={pick?.open} />
                  {/* the files: downloads raised, the show toggles as ghosts, in one row that wraps */}
                  <div className="row files">
                    <a className="button" href={`${base}&doc=${d.id}&download=1`}>
                      <Download size={16} />
                      Download {d.file}
                    </a>
                    <a className="button" href={`${mdBase}&doc=${encodeURIComponent(d.id)}&download=1`}>
                      <Download size={16} />
                      Download DESIGN.md
                    </a>
                    <button type="button" className="ghost toggle" aria-expanded={json === d.id} onClick={() => setJson(json === d.id ? null : d.id)}>
                      {json === d.id ? "Hide the file" : "Show the file (JSON)"}
                      <ChevronDown size={14} />
                    </button>
                    <button type="button" className="ghost toggle" aria-expanded={md?.id === d.id} onClick={() => showMd(d.id)}>
                      {md?.id === d.id ? "Hide DESIGN.md" : "Show DESIGN.md"}
                      <ChevronDown size={14} />
                    </button>
                  </div>
                </div>
              </div>
              <FactsMore doc={doc} />
              {json === d.id && (
                <pre className="json dsg-json" aria-label={d.file}>
                  {JSON.stringify(stored, null, 2)}
                </pre>
              )}
              {md?.id === d.id && (
                <pre className="json dsg-json" aria-label="DESIGN.md">
                  {md.text}
                </pre>
              )}
              {here && info && (
                <ElementPicker
                  // a new part is a new window: the one that is open closes by itself when the click lands elsewhere
                  key={`${d.id}|${JSON.stringify(here.target)}`}
                  info={info}
                  target={here.target}
                  anchor={here.anchor}
                  saving={saving || !!busy}
                  pending={pending && (pending.doc === d.id || pending.doc === ALL_DOCUMENTS) ? pending : null}
                  words={plain}
                  onChoose={(slot, alt, scope) => void choose(d.id, slot, alt, scope)}
                  onReset={(slot, scope) => void reset(d.id, slot, scope)}
                  onClose={() => setOpen((now) => (now === here ? null : now))}
                />
              )}
            </article>
          );
        })}
      </div>
      <div className="row">
        <a className="button primary" href={`${base}&all=1&download=1`}>
          <Download size={16} />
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
