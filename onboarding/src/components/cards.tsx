"use client";

import { useEffect, useRef, useState } from "react";
import type { Health, PlanItem, Question, QuestionOption, Session, Token } from "@/lib/types";
import { Slide, themeFromSession, themeKey, type BrandTheme } from "./proof";

type Example = Health["example"] | undefined;
const exampleLabel = (e: Example) =>
  !e || e.name === "specimen"
    ? "Use the example document"
    : `Use the ${e.name} example (${[e.web ? `${e.web} web ${e.web === 1 ? "page" : "pages"}` : "", e.pdf ? `${e.pdf} ${e.pdf === 1 ? "PDF" : "PDFs"}` : ""].filter(Boolean).join(", ")})`;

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

export function CompanyCard(props: { session: Session; busy: boolean; example?: Example; onSubmit: (name: string, website?: string, description?: string) => void }) {
  const c = props.session.company;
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
          {props.example?.company && (
            <>
              {" "}
              <button
                type="button"
                className="link"
                disabled={props.busy}
                onClick={() => (props.onSubmit(props.example!.company!.name, props.example!.company!.website), setEditing(false))}
              >
                Try it with {props.example.company.name}
              </button>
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
          <p className="sub">Maybe also? The guide asks about these. ✦ = suggested for your company by the model on the Spark.</p>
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

export function UploadCard(props: { session: Session; busy: boolean; example?: Example; onUpload: (files: File[]) => void; onUrl: (url: string) => void; onUrls: (urls: string[]) => void; onExample: () => void }) {
  const { files, id, step } = props.session;
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [url, setUrl] = useState("");
  // every file of a drop or a selection, not only the first
  const take = (list: FileList | null) => {
    const all = Array.from(list ?? []);
    if (all.length) props.onUpload(all);
  };
  const hasExample = files.some((f) => f.name === "example-document.pdf") || (props.example?.name !== "specimen" && files.length >= (props.example?.web ?? 0) + (props.example?.pdf ?? 0));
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
          {!hasExample && (
            <button onClick={props.onExample} disabled={props.busy}>
              {exampleLabel(props.example)}
            </button>
          )}
        </div>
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
        <p className="hint">Files stay on this laptop; pages are opened in a headless browser here. Code measures fonts and colours; a local model only labels what each one is.</p>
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
} as const;

// ------------------------------------------------------------------------------- rules a guide states in words

/** Sentences from a brand guide's own text that read as rules. The owner confirms or drops each; nothing counts before. */
export function GuideRulesCard(props: { session: Session; busy: boolean; onDecide: (ids: string[] | "all", action: "confirm" | "drop") => void }) {
  const rules = props.session.rules.filter((r) => r.check_spec.type === "guide_statement");
  const open = rules.filter((r) => r.status === "candidate");
  return (
    <Card n={5} title="Rules your guide states" state={open.length ? "now" : "past"} aside={<span className="count">{open.length ? `${open.length} to confirm` : `${rules.length} confirmed`}</span>}>
      <p className="reason">
        Copied word for word from your brand guide. A local model only marked which sentences are rules; you decide which ones count.
      </p>
      {rules.map((r) => (
        <div className={`q ${r.status === "candidate" ? "current" : "done"}`} key={r.id}>
          <p>
            <b>{String(r.check_spec.topic ?? "rule")}</b> · {r.statement}
          </p>
          <p className="reason">{String(r.check_spec.source_name ?? "")}</p>
          {r.status === "candidate" ? (
            <div className="row end">
              <button disabled={props.busy} onClick={() => props.onDecide([r.id], "drop")}>
                Not a rule
              </button>
              <button disabled={props.busy} onClick={() => props.onDecide([r.id], "confirm")}>
                Confirm
              </button>
            </div>
          ) : (
            <p className="reason">confirmed</p>
          )}
        </div>
      ))}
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

export function ResultCard({ session, masterBrandPath }: { session: Session; masterBrandPath?: string | null }) {
  const [json, setJson] = useState<string | null>(null);
  const [open, setOpen] = useState<keyof typeof EXPORTS | null>(null);
  const [syncState, setSyncState] = useState<string | null>(null);
  const missing = session.plan.filter((p) => p.selected && !p.covered_by.length);
  const show = async (which: keyof typeof EXPORTS) => {
    if (open === which) return setOpen(null);
    const res = await fetch(`${EXPORTS[which].route}?sessionId=${session.id}`);
    setJson(await res.text());
    setOpen(which);
  };
  const syncToEngine = async () => {
    setSyncState("Syncing to Agentic Engine & Qontext…");
    try {
      const masterRes = await fetch(`/api/master-brand?sessionId=${session.id}`);
      const payload = await masterRes.json();
      const syncRes = await fetch("http://localhost:8000/api/brand/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!syncRes.ok) throw new Error(`HTTP ${syncRes.status}`);
      const data = await syncRes.json();
      setSyncState(`Synced '${data.brand?.brand_id}' to Qontext & generated Brand Design Kit.`);
    } catch {
      setSyncState("Saved locally. Start the FastAPI server (port 8000) for live Qontext & presentation generation.");
    }
  };
  return (
    <Card
      n={7}
      title="Your brand file"
      state={session.step === "done" ? "now" : "idle"}
      aside={<span className="count">rule set v{session.rule_set_version}</span>}
    >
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

      {missing.length > 0 && (
        <p className="note">
          <b>No example yet for:</b> {missing.map((p) => p.label).join(" · ")}
        </p>
      )}

      <div className="exports">
        <div className="export">
          <h3>
            master_brand.json <em>team contract</em>
          </h3>
          <p>What the generation engine and the dashboard read: name, colours, typefaces and the rules you confirmed. Values onboarding has not found stay empty.</p>
          <div className="row">
            <a className="button primary" href={`/api/master-brand?sessionId=${session.id}&download=1`}>
              Download
            </a>
            <button onClick={() => show("master")}>{open === "master" ? "Hide" : "Show"}</button>
            <button onClick={syncToEngine}>Sync to Agent Engine</button>
          </div>
          {masterBrandPath && <p className="hint">Also kept up to date at {masterBrandPath}.</p>}
          {syncState && <p className="hint">{syncState}</p>}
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
            <button onClick={() => show("full")}>{open === "full" ? "Hide" : "Show"}</button>
          </div>
        </div>
      </div>
      {open && json && (
        <pre className="json" aria-label={EXPORTS[open].label}>
          {json}
        </pre>
      )}
    </Card>
  );
}

// ------------------------------------------------------------------------------- 6 design systems

type DsIndex = {
  brand_id: string;
  count: number;
  documents: { id: string; label: string; file: string; archetype: string; medium: string; format: string; has_example: boolean; drift_in_examples: number; ready: boolean }[];
};
type DsColor = { role: string; token: string | null; value: string; computed?: string };
type DsDoc = {
  document: { label: string; archetype: { label: string }; medium: string; page: { format?: string; width?: number; height?: number | null; unit?: string } };
  typography: { roles: Record<string, { font: string; size: string; weight: number; line_height: number; source: string }> };
  blocks: { id: string; label: string; required: boolean; holds: string[]; type_role: string; colors: Record<string, DsColor>; contrast: { pair: string; ratio: number; needs: number; passes: boolean }[] }[];
  examples: { source: string; drift: { what: string; expected: string; found: string }[] }[];
  status: { ready: boolean; notes: string[]; open_questions: string[] };
};

/** One design system per planned document: the list, a readable view of one, and the files. */
export function DesignSystemsCard({ session, path }: { session: Session; path?: string | null }) {
  const [index, setIndex] = useState<DsIndex | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [doc, setDoc] = useState<DsDoc | null>(null);
  const [json, setJson] = useState<string | null>(null);
  const [showJson, setShowJson] = useState(false);
  const base = `/api/design-systems?sessionId=${session.id}`;

  useEffect(() => {
    let alive = true;
    fetch(base)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => alive && setIndex(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [base, session.updated_at]);

  useEffect(() => {
    if (!openId) return;
    let alive = true;
    fetch(`${base}&doc=${openId}`)
      .then((r) => r.text())
      .then((t) => {
        if (!alive) return;
        setJson(t);
        setDoc(JSON.parse(t));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [base, openId, session.updated_at]);

  if (!index) return null;
  const px = (size: string) => Math.min(38, Math.max(12, parseFloat(size) * (size.endsWith("pt") ? 1.33 : 1) * (parseFloat(size) > 40 ? 0.34 : 0.9)));
  return (
    <Card n={6} title="Design systems" state={session.step === "done" ? "now" : "idle"} aside={<span className="count">{index.count} documents · {index.count + 1} JSON files</span>}>
      <p className="sub first">
        One file per document on your plan: its format and blocks, with every colour, typeface and size taken from your brand. Sizes follow your own type scale, capped for
        the format.
      </p>
      <div className="ds-list">
        {index.documents.map((d) => (
          <div key={d.id} className={`ds ${openId === d.id ? "open" : ""}`}>
            <button className="ds-row" onClick={() => (setOpenId(openId === d.id ? null : d.id), setShowJson(false))} aria-expanded={openId === d.id}>
              <span className="ds-label">{d.label}</span>
              <span className="ds-meta">
                {d.archetype} · {d.format} · {d.medium}
              </span>
              {d.has_example && <span className="seen">example in</span>}
              {d.drift_in_examples > 0 && <span className="drift">{d.drift_in_examples} drift</span>}
              <span className={`status ${d.ready ? "confirmed" : "question"}`}>{d.ready ? "ready" : "needs a look"}</span>
              <code>{d.file}</code>
            </button>
            {openId === d.id && doc && (
              <div className="ds-body">
                <div className="ds-cols">
                  <div>
                    <h4>Type</h4>
                    {Object.entries(doc.typography.roles).map(([role, t]) => (
                      <div className="ds-type" key={role} title={t.source}>
                        <span style={{ fontFamily: `"${t.font}", sans-serif`, fontSize: px(t.size), fontWeight: t.weight, lineHeight: 1.15 }}>{role === "title" ? doc.document.label : "Aa"}</span>
                        <em>
                          {role} · {t.font} · {t.size} · {t.weight}
                        </em>
                      </div>
                    ))}
                  </div>
                  <div>
                    <h4>Blocks</h4>
                    {doc.blocks.map((b) => {
                      const fill = b.colors.fill ?? b.colors.header_fill;
                      const fails = b.contrast.some((c) => !c.passes);
                      return (
                        <div className="ds-block" key={b.id} title={b.holds.join(" · ")}>
                          <span className="chipbar" style={{ background: fill?.value ?? "transparent", borderColor: fill ? "transparent" : undefined }} />
                          <span className="b-label">
                            {b.label}
                            {!b.required && <em> optional</em>}
                          </span>
                          <span className="b-dots">
                            {Object.entries(b.colors).map(([k, c]) => (
                              <i key={k} style={{ background: c.value }} title={`${k}: ${c.value}${c.token ? ` (${c.token})` : c.computed ? " (computed)" : ""}`} />
                            ))}
                          </span>
                          <span className={`b-contrast ${fails ? "bad" : ""}`} title={b.contrast.map((c) => `${c.pair}: ${c.ratio}:1 (needs ${c.needs}:1)`).join("\n")}>
                            {Math.min(...b.contrast.map((c) => c.ratio)).toFixed(1)}:1
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                {doc.examples.some((e) => e.drift.length > 0) && (
                  <p className="note warn">
                    <b>Your example drifts from the brand:</b>{" "}
                    {doc.examples.flatMap((e) => e.drift.map((x) => `${x.what}: ${x.found} instead of ${x.expected} (${e.source})`)).join(" · ")}
                  </p>
                )}
                {doc.status.notes.length > 0 && <p className="hint">{doc.status.notes.join(" · ")}</p>}
                <div className="row">
                  <a className="button" href={`${base}&doc=${d.id}&download=1`}>
                    Download {d.file}
                  </a>
                  <button onClick={() => setShowJson(!showJson)}>{showJson ? "Hide JSON" : "Show JSON"}</button>
                </div>
                {showJson && json && <pre className="json">{json}</pre>}
              </div>
            )}
          </div>
        ))}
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
    </Card>
  );
}
