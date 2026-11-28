"use client";

import { useRef, useState } from "react";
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
    <Card n={2} title="Documents you need" state={step === "plan" ? "now" : step === "company" ? "idle" : "past"} aside={<span className="count">{selected.length} on the plan</span>}>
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

export function UploadCard(props: { session: Session; busy: boolean; example?: Example; onUpload: (files: File[]) => void; onUrl: (url: string) => void; onExample: () => void }) {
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
    <Card n={3} title="Your files and pages" state={step === "upload" ? "now" : "past"} aside={files.length ? <span className="count">{files.length} measured</span> : null}>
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
            <p>{f.kind === "web" ? "web page, read live" : `${f.pages} ${f.pages === 1 ? "page" : "pages"} · ${(f.bytes / 1024).toFixed(0)} kB`}</p>
            <ul>
              <li>
                <b>{f.stats.colors}</b> colours measured
              </li>
              <li>
                <b>{f.stats.fonts}</b> typefaces measured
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
  const missing = session.plan.filter((p) => p.selected && !p.covered_by.length);
  const show = async (which: keyof typeof EXPORTS) => {
    if (open === which) return setOpen(null);
    const res = await fetch(`${EXPORTS[which].route}?sessionId=${session.id}`);
    setJson(await res.text());
    setOpen(which);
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
