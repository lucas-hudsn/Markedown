"use client";

import { Fragment, useEffect, useRef, useState } from "react";
import type { ExampleInfo, Health, PlanItem, Question, QuestionOption, Session, Token } from "@/lib/types";
import { BrandSheet } from "./brand-sheet";
import { DesignGallery } from "./design-gallery";
import { Slide, themeFromSession, themeKey, type BrandTheme } from "./proof";
import { BrandScanPreview } from "./scan-preview";

type Example = Health["example"] | undefined;

function Card(props: { n: number; title: string; state: "now" | "past" | "idle"; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`card ${props.state}`}>
      <header>
        <span className="num">{props.n}</span>
        <h2>{props.title}</h2>
        {props.aside && <div className="card-aside">{props.aside}</div>}
      </header>
      {props.children}
    </section>
  );
}

// ------------------------------------------------------------------------------- 1 company

export function CompanyCard(props: { session: Session; busy: boolean; sets: ExampleInfo[]; onSubmit: (name: string, website?: string, description?: string) => void }) {
  const c = props.session.company;
  const known = props.sets.filter((s) => s.company);
  const [name, setName] = useState("");
  const [website, setWebsite] = useState("");
  const [fix, setFix] = useState("");
  const [editing, setEditing] = useState(false);

  if (!c || editing) {
    return (
      <Card n={1} title="Your company" state="now">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            props.onSubmit(name.trim(), website.trim() || undefined);
            setEditing(false);
          }}
        >
          <input autoFocus className="grow" placeholder="Company name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Company name" />
          <input className="mid" placeholder="Website (optional)" value={website} onChange={(e) => setWebsite(e.target.value)} aria-label="Website" />
          <button className="primary" disabled={props.busy || !name.trim()}>
            Look up
          </button>
        </form>
        <p className="hint">
          Or just say it. The guide looks the name up on the web and files you into one of 848 business categories.
          {known.length > 0 && (
            <>
              {" "}
              Try it with{" "}
              {known.map((s, i) => (
                <Fragment key={s.id}>
                  {i > 0 && (i === known.length - 1 ? " or " : ", ")}
                  <button type="button" className="link" disabled={props.busy} onClick={() => (props.onSubmit(s.company!.name, s.company!.website), setEditing(false))}>
                    {s.company!.name}
                  </button>
                </Fragment>
              ))}
              .
            </>
          )}
        </p>
      </Card>
    );
  }

  const r = c.research;
  return (
    <Card
      n={1}
      title="Your company"
      state={props.session.step === "company" ? "now" : "past"}
      aside={
        <button className="link" onClick={() => (setName(c.name), setWebsite(c.website ?? ""), setEditing(true))}>
          Change
        </button>
      }
    >
      <div className="company">
        <h3>{c.name}</h3>
        <p>{c.summary}</p>
        <div className="crumbs" title={c.reason}>
          <span>{c.sector}</span>
          <span>{c.family}</span>
          <span className="leaf">{c.category}</span>
          <em>{Math.round(c.confidence * 100)} % sure</em>
        </div>
        {r.mode === "unavailable" ? (
          <p className="note warn">
            Web research did not run: {r.error} Classified from the name{c.described_by_user ? " and your description" : ""} only.
          </p>
        ) : (
          <details className="sources">
            <summary>
              {r.sources.length} web sources via Tavily{r.mode === "keyless" ? " (keyless)" : ""}
            </summary>
            <ul>
              {r.sources.map((s, i) => (
                <li key={`${i}-${s.url}`}>
                  <a href={s.url} target="_blank" rel="noreferrer">
                    {s.title}
                  </a>
                  <span>{s.snippet}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        <form
          className="row fix"
          onSubmit={(e) => {
            e.preventDefault();
            if (!fix.trim()) return;
            props.onSubmit(c.name, c.website, fix.trim());
            setFix("");
          }}
        >
          <input className="grow" placeholder="Not right? Say in one sentence what you do" value={fix} onChange={(e) => setFix(e.target.value)} />
          <button disabled={props.busy || !fix.trim()}>Reclassify</button>
        </form>
      </div>
    </Card>
  );
}

// ------------------------------------------------------------------------------- 2 plan

const ORIGIN: Record<PlanItem["origin"], string> = {
  core: "every company",
  sector: "typical for your sector",
  "sector-maybe": "some in your sector",
  suggested: "suggested for you",
  user: "added by you",
};

export function PlanCard(props: {
  session: Session;
  busy: boolean;
  onToggle: (id: string, selected: boolean) => void;
  onAdd: (label: string) => void;
  onConfirm: () => void;
}) {
  const { plan, step } = props.session;
  const [custom, setCustom] = useState("");
  const selected = plan.filter((p) => p.selected);
  const maybe = plan.filter((p) => !p.selected);
  const chip = (p: PlanItem) => (
    <button
      key={p.id}
      className={`doc ${p.selected ? "on" : ""} ${p.origin}`}
      onClick={() => props.onToggle(p.id, !p.selected)}
      title={`${p.why} (${ORIGIN[p.origin]})`}
      aria-pressed={p.selected}
    >
      <span className="box" aria-hidden />
      <span className="lbl">{p.label}</span>
      {p.origin === "suggested" && <span className="mark">✦</span>}
      {p.covered_by.length > 0 && <span className="seen">example in</span>}
    </button>
  );
  return (
    <Card n={3} title="Documents you need" state={step === "plan" ? "now" : "past"} aside={<span className="count">{selected.length} on the plan</span>}>
      <div className="docs">{selected.map(chip)}</div>
      {maybe.length > 0 && (
        <>
          <p className="sub">Maybe also? The guide asks about these. ✦ = suggested for your company by the model.</p>
          <div className="docs">{maybe.map(chip)}</div>
        </>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (!custom.trim()) return;
          props.onAdd(custom.trim());
          setCustom("");
        }}
      >
        <input className="grow" placeholder="Something missing? Add a document type" value={custom} onChange={(e) => setCustom(e.target.value)} />
        <button disabled={!custom.trim()}>Add</button>
        {step === "plan" && (
          <button type="button" className="primary" disabled={props.busy} onClick={props.onConfirm}>
            That&rsquo;s everything
          </button>
        )}
      </form>
    </Card>
  );
}

// ------------------------------------------------------------------------------- 3 upload

type Found = { url: string; kind: string; title: string; why: string; score: number; gated: boolean; measurable: boolean; default_on: boolean };

/**
 * "Find my brand sources": one website address in, a list of pages to tick. Nothing is read before the
 * owner says so. A page behind a login and a PDF are listed, greyed, with what to do about them.
 */
function SourceFinder(props: { session: Session; busy: boolean; onUrls: (urls: string[]) => void }) {
  const [site, setSite] = useState(props.session.company?.website ?? "");
  const [state, setState] = useState<"idle" | "looking" | "done">("idle");
  const [found, setFound] = useState<{ domain: string; sources: Found[]; notes: string[]; requests: number } | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const have = new Set(props.session.files.map((f) => f.url).filter(Boolean));
  const look = async () => {
    setState("looking");
    setError("");
    try {
      const res = await fetch("/api/discover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: props.session.id, url: site.trim() }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? res.statusText);
      setFound(data);
      setTicked(new Set((data.sources as Found[]).filter((s) => s.default_on && s.measurable).map((s) => s.url)));
    } catch (err) {
      setFound(null);
      setError(err instanceof Error ? err.message : String(err));
    }
    setState("done");
  };
  const toggle = (url: string) => setTicked((old) => (old.has(url) ? new Set([...old].filter((u) => u !== url)) : new Set([...old, url])));
  const chosen = [...ticked].filter((u) => !have.has(u));
  return (
    <div className="finder">
      <form className="row center" onSubmit={(e) => (e.preventDefault(), site.trim() && void look())}>
        <input className="grow" placeholder="Your website, and I look for your brand pages" value={site} onChange={(e) => setSite(e.target.value)} aria-label="Website to search for brand pages" />
        <button disabled={props.busy || state === "looking" || !site.trim()}>{state === "looking" ? "Looking …" : "Find my brand pages"}</button>
      </form>
      {error && <p className="hint">{error}</p>}
      {found && (
        <>
          <p className="hint">
            {found.sources.length ? `Found on ${found.domain}, in ${found.requests} requests. Tick what I should read.` : `Nothing found on ${found.domain}.`}
          </p>
          <ul style={{ listStyle: "none", padding: 0, margin: "8px 0", textAlign: "left" }}>
            {found.sources.map((s) => (
              <li key={s.url} style={{ padding: "6px 0", opacity: s.measurable ? 1 : 0.6 }}>
                <label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
                  <input type="checkbox" disabled={!s.measurable || have.has(s.url)} checked={ticked.has(s.url) || have.has(s.url)} onChange={() => toggle(s.url)} style={{ marginTop: 4 }} />
                  <span>
                    <b>{s.title || s.url}</b> <span className="count">· {s.kind.replace(/-/g, " ")}</span>
                    <br />
                    <span className="count">
                      <a href={s.url} target="_blank" rel="noreferrer">
                        {s.url.replace(/^https?:\/\//, "").slice(0, 70)}
                      </a>{" "}
                      · {s.why}
                      {have.has(s.url) ? " · already read" : s.gated ? " · behind a login: export it as a PDF and drop it in" : !s.measurable ? " · a file: download it and drop it in" : ""}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {found.notes.map((n) => (
            <p className="hint" key={n}>
              {n}
            </p>
          ))}
          <div className="row center">
            <button disabled={props.busy || !chosen.length} onClick={() => props.onUrls(chosen)}>
              {chosen.length ? `Read ${chosen.length === 1 ? "this page" : `these ${chosen.length} pages`}` : "Nothing ticked"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

const bare = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/+$/, "").toLowerCase();

/**
 * One click instead of the file dialog: the example sets in local-examples/. The documents are read from this
 * laptop's disk, one after the other; a set's web pages are a second, smaller click.
 */
function ExampleSets(props: { sets: ExampleInfo[]; session: Session; busy: boolean; onSet: (id: string) => void; onPages: (id: string) => void }) {
  const { files, company } = props.session;
  const names = new Set(files.filter((f) => f.kind !== "web").map((f) => f.name));
  const urls = new Set(files.flatMap((f) => (f.url ? [bare(f.url)] : [])));
  const own = (company?.name ?? "").trim().toLowerCase();
  const sets = props.sets.filter((s) => s.files.length || s.urls.length);
  if (!sets.length) return null;
  const absent = sets.flatMap((s) => {
    const n = s.files.filter((f) => !f.present).length;
    return n ? [`${n} of the ${s.name} ${n === 1 ? "file" : "files"} (local-examples/${s.id}/documents/)`] : [];
  });
  return (
    <div className="sets">
      <p className="hint">Or one click: real documents that are on this laptop.</p>
      <div className="row center">
        {sets.map((s) => {
          const here = s.files.filter((f) => f.present);
          const todo = here.filter((f) => !names.has(f.name));
          const pages = s.urls.filter((u) => !urls.has(bare(u)));
          const noun = s.files.every((f) => /\.pdf$/i.test(f.name)) ? "PDF" : "file";
          const isOwn = !!own && (own === s.name.toLowerCase() || own.startsWith(s.name.toLowerCase() + " "));
          return (
            <span className="set" key={s.id}>
              {s.files.length > 0 && (
                <button
                  className={isOwn && todo.length ? "primary" : ""}
                  disabled={props.busy || !todo.length}
                  onClick={() => props.onSet(s.id)}
                  title={here.map((f) => f.name).join("\n")}
                >
                  {s.name} ·{" "}
                  {!here.length
                    ? "not on this laptop"
                    : !todo.length
                      ? `${here.length} ${noun}s in ✓`
                      : `${here.length < s.files.length ? `${here.length} of ${s.files.length}` : here.length} ${noun}${s.files.length === 1 ? "" : "s"}`}
                </button>
              )}
              {pages.length > 0 && (
                <button className="link" disabled={props.busy} onClick={() => props.onPages(s.id)} title={pages.map(bare).join("\n")}>
                  {s.files.length ? "+" : `${s.name} ·`} {pages.length} web {pages.length === 1 ? "page" : "pages"}
                </button>
              )}
            </span>
          );
        })}
      </div>
      {absent.length > 0 && <p className="hint">Not on this laptop: {absent.join("; ")}.</p>}
    </div>
  );
}

export function UploadCard(props: {
  session: Session;
  busy: boolean;
  example?: Example;
  sets: ExampleInfo[];
  onUpload: (files: File[]) => void;
  onUrl: (url: string) => void;
  onUrls: (urls: string[]) => void;
  onExample: () => void;
  onSet: (id: string) => void;
  onSetPages: (id: string) => void;
}) {
  const { files, id, step } = props.session;
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [url, setUrl] = useState("");
  // every file of a drop or a selection, not only the first
  const take = (list: FileList | null) => {
    const all = Array.from(list ?? []);
    if (all.length) props.onUpload(all);
  };
  // the built-in specimen is offered when no real set is configured as the example
  const specimen = (!props.example || props.example.name === "specimen") && !files.some((f) => f.name === "example-document.pdf");
  return (
    <Card n={2} title="Your files and pages" state={step === "upload" ? "now" : "past"} aside={files.length ? <span className="count">{files.length} measured</span> : null}>
      <div
        className={`drop ${over ? "over" : ""}`}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => (e.preventDefault(), setOver(false), take(e.dataTransfer.files))}
      >
        <p>
          <b>Drop files here</b> — PDF, PowerPoint or Word: an offer, an invoice, a brand guide, a deck, a template. Messy is fine.
        </p>
        <div className="row center">
          <button onClick={() => input.current?.click()} disabled={props.busy}>
            Choose files
          </button>
          {specimen && (
            <button onClick={props.onExample} disabled={props.busy}>
              Use the example document
            </button>
          )}
        </div>
        <ExampleSets sets={props.sets} session={props.session} busy={props.busy} onSet={props.onSet} onPages={props.onSetPages} />
        <input ref={input} type="file" accept="application/pdf,.pdf,.pptx,.potx,.docx,.dotx" multiple hidden onChange={(e) => (take(e.target.files), (e.target.value = ""))} />
        <form
          className="row center"
          onSubmit={(e) => {
            e.preventDefault();
            if (!url.trim()) return;
            props.onUrl(url.trim());
            setUrl("");
          }}
        >
          <input className="grow" placeholder="Or a web page: your brand portal, your homepage …" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Web page address" />
          <button disabled={props.busy || !url.trim()}>Read page</button>
        </form>
        <SourceFinder session={props.session} busy={props.busy} onUrls={props.onUrls} />
        <p className="hint">Files stay on this laptop; pages are opened in a headless browser here. Code measures fonts and colours; the vision model only labels what each one is.</p>
      </div>
      {files.map((f) => (
        <div className="file" key={f.id}>
          <div className="thumbs">
            {f.thumbs.map((t, i) => {
              const label = f.labels.find((l) => l.page === i + 1);
              return (
                <figure key={t}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/file?sessionId=${id}&name=${t}`} alt={`${f.name}, page ${i + 1}`} />
                  <figcaption title={label?.note}>
                    {f.kind !== "web" && <b>p.{i + 1}</b>} {label?.doc_type_label ?? (i === 0 ? "?" : "")}
                    {label && label.confidence > 0 && <em>{Math.round(label.confidence * 100)} %</em>}
                  </figcaption>
                </figure>
              );
            })}
          </div>
          <div className="file-meta">
            <h3>
              {f.url ? (
                <a href={f.url} target="_blank" rel="noreferrer">
                  {f.name}
                </a>
              ) : (
                f.name
              )}
            </h3>
            <p>
              {f.kind === "web"
                ? f.read_by === "firecrawl"
                  ? "your own site, as Firecrawl's brand scan reads it (experiment)"
                  : f.found_by_guide
                  ? "your own site, found by the web research and read live"
                  : "web page, read live"
                : `${f.pages} ${f.pages === 1 ? "page" : "pages"} · ${(f.bytes / 1024).toFixed(0)} kB${f.picture_only ? " · pictures only, no text layer" : ""}`}
            </p>
            <ul>
              <li>
                <b>{f.stats.colors}</b> {f.picture_only ? "colours counted in the pixels" : "colours measured"}
              </li>
              <li>
                {f.picture_only ? (
                  "typefaces can't be read from a picture"
                ) : (
                  <>
                    <b>{f.stats.fonts}</b> typefaces measured
                  </>
                )}
              </li>
              <li>
                <b>{f.stats.declared}</b> values stated in writing
              </li>
              <li className="hint-li">
                {f.labels[0]?.note}
              </li>
              {f.logo && (
                <li className="hint-li">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/file?sessionId=${id}&name=${f.logo.image}`} alt="logo found in this source" style={{ maxHeight: 32, maxWidth: 120, verticalAlign: "middle", background: f.logo.background ?? "transparent" }} /> logo, {f.logo.how} ·{" "}
                  {f.logo.picked_by === "model" ? "picked by the vision model" : "code's first choice"}, not confirmed
                </li>
              )}
            </ul>
          </div>
          {f.scan && <BrandScanPreview scan={f.scan} site={f.name.replace(/ \(.*$/, "")} />}
        </div>
      ))}
    </Card>
  );
}

// ------------------------------------------------------------------------------- 4 decisions

function readableOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? "#17181A" : "#FFFFFF";
}

function OptionTile(props: { q: Question; o: QuestionOption; chosen: boolean; rejected: boolean; disabled: boolean; theme?: BrandTheme; onPick: () => void }) {
  const { q, o } = props;
  const sample = o.sample ?? (q.kind === "color" ? "Heading" : "Heading sample");
  // a colour is easier to judge in use than as a chip: the same sample slide, with this option in place
  const key = q.kind === "color" && props.theme ? themeKey(q.token_path) : null;
  return (
    <button className={`opt ${props.chosen ? "chosen" : ""} ${props.rejected ? "rejected" : ""}`} onClick={props.onPick} disabled={props.disabled}>
      <span className="key">{o.key}</span>
      {q.kind === "color" ? (
        <>
          {key && <Slide theme={{ ...props.theme!, [key]: o.value }} mark={key} />}
          <span className="swatch" style={key ? { background: o.value, color: readableOn(o.value), height: 34 } : { background: o.value, color: readableOn(o.value) }}>
            {o.value}
          </span>
          <span className="specimen" style={{ color: o.value }}>
            {sample}
          </span>
        </>
      ) : (
        <span className="specimen font" style={{ fontFamily: `"${o.value}", sans-serif` }}>
          {sample}
          <small style={{ fontFamily: `"${o.value}", sans-serif` }}>ABCDEFG abcdefg 0123456789 €</small>
        </span>
      )}
      <span className="opt-title">
        {o.title}
        {o.declared && <em className="badge">declared</em>}
      </span>
      <span className="opt-detail">{o.detail}</span>
      <span className="share" title="Share of the weighted evidence">
        <i style={{ width: `${Math.round(o.share * 100)}%` }} />
        <b>{Math.round(o.share * 100)} %</b>
      </span>
    </button>
  );
}

export function DecisionCards(props: { session: Session; busy: boolean; onChoose: (id: string, c: "A" | "B" | "both" | "neither" | "ask") => void }) {
  const { step } = props.session;
  const parked = props.session.questions.filter((q) => q.status === "parked");
  const questions = props.session.questions.filter((q) => q.status !== "parked");
  const open = questions.filter((q) => q.status === "open");
  const current = open[0];
  const theme = themeFromSession(props.session);
  return (
    <Card n={4} title="Which one is right?" state={step === "decide" ? "now" : "past"} aside={<span className="count">{open.length ? `${open.length} to settle` : "all settled"}</span>}>
      {questions.map((q) => {
        const isCurrent = q === current;
        const done = q.status !== "open";
        const choice = q.answer?.choice;
        return (
          <div className={`q ${isCurrent ? "current" : ""} ${done ? "done" : ""}`} key={q.id}>
            <h3>{q.title}</h3>
            <p className="reason">{q.reason}</p>
            <div className="opts">
              {q.options.map((o) => (
                <OptionTile
                  key={o.key}
                  q={q}
                  o={o}
                  chosen={choice === o.key || choice === "both"}
                  rejected={done && choice !== o.key && choice !== "both"}
                  disabled={props.busy || !isCurrent}
                  theme={theme}
                  onPick={() => props.onChoose(q.id, o.key)}
                />
              ))}
            </div>
            {isCurrent && (
              <div className="row end">
                <button disabled={props.busy} onClick={() => props.onChoose(q.id, "both")}>
                  Both are fine
                </button>
                <button disabled={props.busy} onClick={() => props.onChoose(q.id, "neither")}>
                  Neither
                </button>
              </div>
            )}
            {done && (
              <p className="verdict">
                {choice === "both" && "Both are fine: kept flexible, not checked."}
                {choice === "neither" && "Neither: sent to the review list."}
                {(choice === "A" || choice === "B") && (
                  <>
                    Confirmed <b>{q.options.find((o) => o.key === choice)?.value}</b>
                    {q.answer?.via === "voice" && q.answer.heard ? ` — heard “${q.answer.heard}”` : ` — by ${q.answer?.via}`}
                  </>
                )}
              </p>
            )}
            {!done && !isCurrent && <p className="verdict muted">Next up.</p>}
          </div>
        );
      })}
      {parked.length > 0 && (
        <div className="q done">
          <h3>
            {parked.length} smaller {parked.length === 1 ? "point" : "points"}, parked
          </h3>
          <p className="reason">The answer would change little, or enough has been asked. The leading value is kept and stays unconfirmed.</p>
          {parked.map((q) => (
            <div className="row" key={q.id} style={{ marginTop: 6 }}>
              <span className="count" style={{ flex: "1 1 260px" }}>
                {q.title} {q.options[0].value} or {q.options[1].value}
              </span>
              <button disabled={props.busy} onClick={() => props.onChoose(q.id, "ask")}>
                Ask me
              </button>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------------------- 5 result

const STATUS_TEXT: Record<Token["status"], string> = {
  confirmed: "confirmed by you",
  derived: "measured, not yet confirmed",
  conflict: "files disagree",
  question: "needs your call",
  flexible: "flexible",
  accident: "stray, kept as evidence",
};

const EXPORTS = {
  master: { route: "/api/master-brand", label: "master_brand.json" },
  full: { route: "/api/profile", label: "full brand file" },
  md: { route: "/api/design-md", label: "DESIGN.md" },
} as const;

// ------------------------------------------------------------------------------- rules a guide states in words

/** Sentences from a brand guide's own text that read as rules. The owner confirms or drops each; nothing counts before. */
export function GuideRulesCard(props: { session: Session; busy: boolean; onDecide: (ids: string[] | "all", action: "confirm" | "drop") => void }) {
  const rules = props.session.rules.filter((r) => r.check_spec.type === "guide_statement");
  const open = rules.filter((r) => r.status === "candidate");
  return (
    <Card n={5} title="Rules your guide states" state={open.length ? "now" : "past"} aside={<span className="count">{open.length ? `${open.length} to confirm` : `${rules.length} confirmed`}</span>}>
      <p className="reason">
        Copied word for word from your brand guide. The model only marked which sentences are rules, and which words describe your voice; you decide which ones count.
      </p>
      {rules.map((r) => {
        const voice = r.check_spec.voice as { kind: "tone" | "audience"; words?: string[] } | undefined;
        return (
        <div className={`q ${r.status === "candidate" ? "current" : "done"}`} key={r.id}>
          {voice ? (
            <p>
              <b>{voice.kind === "tone" ? "your tone of voice" : "who you speak to"}</b> ·{" "}
              {voice.kind === "tone" && (voice.words ?? []).map((w) => <span className="sheet-chip" key={w}>{w}</span>)}
              <span className="reason">from: “{r.statement}”</span>
            </p>
          ) : (
            <p>
              <b>{String(r.check_spec.topic ?? "rule")}</b> · {r.statement}
            </p>
          )}
          <p className="reason">{String(r.check_spec.source_name ?? "")}</p>
          {r.status === "candidate" ? (
            <div className="row end">
              <button disabled={props.busy} onClick={() => props.onDecide([r.id], "drop")}>
                {voice ? "Not us" : "Not a rule"}
              </button>
              <button disabled={props.busy} onClick={() => props.onDecide([r.id], "confirm")}>
                Confirm
              </button>
            </div>
          ) : (
            <p className="reason">confirmed</p>
          )}
        </div>
        );
      })}
      {open.length > 1 && (
        <div className="row end">
          <button disabled={props.busy} onClick={() => props.onDecide("all", "confirm")}>
            Confirm all {open.length}
          </button>
        </div>
      )}
    </Card>
  );
}

function brandSlug(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

export function ResultCard({ session, masterBrandPath }: { session: Session; masterBrandPath?: string | null }) {
  const [json, setJson] = useState<string | null>(null);
  const [open, setOpen] = useState<keyof typeof EXPORTS | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncState, setSyncState] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  const missing = session.plan.filter((p) => p.selected && !p.covered_by.length);
  const brandId = brandSlug(session.company?.name ?? "unnamed") || "unnamed";

  const show = async (which: keyof typeof EXPORTS) => {
    if (open === which) return setOpen(null);
    const res = await fetch(`${EXPORTS[which].route}?sessionId=${encodeURIComponent(session.id)}`);
    setJson(await res.text());
    setOpen(which);
  };

  const continueToPlatform = () => {
    let embedded = false;
    try {
      embedded = typeof window !== "undefined" && window.self !== window.top;
    } catch {
      embedded = true;
    }
    if (embedded) {
      try {
        window.parent.postMessage(
          { type: "markedown:navigate", target: "platform", brandId },
          "*",
        );
        return;
      } catch {}
    }
    if (typeof window !== "undefined") {
      const targetUrl = "http://localhost:3200/brand-kit";
      const opened = window.open(targetUrl, "_blank", "noopener,noreferrer");
      if (!opened) window.location.assign(targetUrl);
    }
  };

  const syncToEngine = async () => {
    setSyncing(true);
    setSyncState({ text: "Syncing to Agentic Engine & Qontext…", tone: "warn" });
    try {
      const masterRes = await fetch(`/api/master-brand?sessionId=${encodeURIComponent(session.id)}`);
      const payload = await masterRes.json();
      const syncRes = await fetch("http://localhost:8000/api/brand/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!syncRes.ok) throw new Error(`HTTP ${syncRes.status}`);
      const data = await syncRes.json();
      setSyncState({
        text: `Synced ‘${data.brand?.brand_id ?? brandId}’ to Qontext & compiled Brand Design Kit.`,
        tone: "ok",
      });
      try {
        if (typeof window !== "undefined" && window.parent && window.parent !== window) {
          window.parent.postMessage(
            {
              type: "markedown:onboarding-updated",
              sessionId: session.id,
              brandName: session.company?.name,
              step: session.step,
              source: "engine-sync",
            },
            "*",
          );
        }
      } catch {}
    } catch {
      setSyncState({
        text: "Saved locally. Start the FastAPI server (port 8000) for live Qontext & presentation generation.",
        tone: "warn",
      });
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Card
      n={7}
      title="Your brand file"
      state={session.step === "done" ? "now" : "idle"}
      aside={<span className="count">rule set v{session.rule_set_version}</span>}
    >
      <BrandSheet session={session} />

      {missing.length > 0 && (
        <p className="note">
          <b>No example yet for:</b> {missing.map((p) => p.label).join(" · ")}
        </p>
      )}

      <div className="result-handoff">
        <div className="result-handoff-copy">
          <span className="eyebrow">Next step</span>
          <h3>Ready for Brand Platform &amp; Creation Studio</h3>
          <p>
            Review tokens, rules, and brand kit previews in Brand Platform, or push directly to the live Agentic Engine &amp; Qontext memory.
          </p>
        </div>
        <div className="result-handoff-actions">
          <button type="button" className="primary handoff-cta" onClick={continueToPlatform}>
            Continue in Brand Platform →
          </button>
          <button type="button" className="handoff-sync" disabled={syncing} onClick={() => void syncToEngine()}>
            {syncing ? "Syncing …" : "Sync to Agentic Engine"}
          </button>
        </div>
        {syncState && <p className={`handoff-status ${syncState.tone}`}>{syncState.text}</p>}
      </div>

      <div className="exports">
        <div className="export">
          <h3>
            master_brand.json <em>team contract</em>
          </h3>
          <p>The file behind the sheet above, as your tools read it: name, colours, typefaces and the rules you confirmed. What was not found stays empty.</p>
          <div className="row">
            <a className="button primary" href={`/api/master-brand?sessionId=${session.id}&download=1`}>
              Download
            </a>
            <button onClick={() => show("master")}>{open === "master" ? "Hide the file" : "Show the file (JSON)"}</button>
          </div>
          {masterBrandPath && <p className="hint">Also kept up to date at {masterBrandPath}.</p>}
        </div>
        <div className="export">
          <h3>
            Full brand file <em>evidence and rules</em>
          </h3>
          <p>
            Everything behind it: {session.evidence.length} evidence rows, {session.tokens.length} tokens with their scores, {session.rules.length} rules, every
            question and answer.
          </p>
          <div className="row">
            <a className="button" href={`/api/profile?sessionId=${session.id}&download=1`}>
              Download
            </a>
            <button onClick={() => show("full")}>{open === "full" ? "Hide the file" : "Show the file (JSON)"}</button>
          </div>
        </div>
        <div className="export">
          <h3>
            DESIGN.md <em>for AI agents</em>
          </h3>
          <p>
            The same brand in the open DESIGN.md format: exact values on top, how to use them below. Only values from your sources become tokens; anything still open is listed
            under Known Gaps. Each document&apos;s own DESIGN.md is with its design above.
          </p>
          <div className="row">
            <a className="button" href={`/api/design-md?sessionId=${session.id}&download=1`}>
              Download
            </a>
            <button onClick={() => show("md")}>{open === "md" ? "Hide the file" : "Show the file (DESIGN.md)"}</button>
          </div>
        </div>
      </div>
      {open && json && (
        <pre className="json" aria-label={EXPORTS[open].label}>
          {json}
        </pre>
      )}
      <details className="devs">
        <summary>For developers: every value with its token name and its evidence</summary>
      <table className="tokens">
          <tbody>
            {session.tokens.map((t) => (
              <tr key={t.path} className={t.status}>
                <td className="tok-sample">
                  {t.$type === "color" ? <span className="dot" style={{ background: t.value }} /> : <span className="aa" style={{ fontFamily: `"${t.value}", sans-serif` }}>Aa</span>}
                </td>
                <td>
                  <code>{t.path}</code>
                  {t.name && <span className="tok-name">{t.name}</span>}
                </td>
                <td className="tok-value">{t.value}</td>
                <td>
                  <span className={`status ${t.status}`}>{t.status === "derived" && t.declared ? "declared, not yet confirmed" : STATUS_TEXT[t.status]}</span>
                </td>
                <td className="tok-src" title={t.score_breakdown.map((c) => `${c.value}: ${Math.round(c.share * 100)} %`).join("\n")}>
                  {t.declared ? "declared · " : ""}
                  {t.evidence.length} evidence rows
                </td>
              </tr>
            ))}
          </tbody>
        </table>
  
        {session.rules.length > 0 && (
          <div className="rules">
            <h3>Rules</h3>
            {session.rules.map((r) => (
              <p key={r.id}>
                <code>{r.id}</code> {r.statement} <em>exact check · v{r.version}</em>
              </p>
            ))}
          </div>
        )}
      </details>
    </Card>
  );
}

// ------------------------------------------------------------------------------- 6 design systems

/** One design system per planned document: a picture of each, its facts next to it, and the files. */
export function DesignSystemsCard({ session, path }: { session: Session; path?: string | null }) {
  const planned = session.plan.filter((p) => p.selected).length;
  return (
    <Card n={6} title="Design systems" state={session.step === "done" ? "now" : "idle"} aside={<span className="count">{planned} {planned === 1 ? "document" : "documents"}</span>}>
      <DesignGallery session={session} path={path} />
    </Card>
  );
}
