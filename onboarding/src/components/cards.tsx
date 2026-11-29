"use client";

import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import type { ExampleInfo, Health, PlanItem, Question, QuestionOption, Session, Token } from "@/lib/types";
import type { Rule } from "@/lib/types";
import { buildPlatformHandoffUrl, buildStudioHandoffUrl, resolveBrandId, resolveDesignMdFilename } from "@/lib/handoff";
import { fetchFileText } from "@/lib/fetch-file-text";
import { contextsVisible, sourceLabels } from "@/lib/scope";
import { eachPromise } from "@/lib/context-question";
import { guideRulesByState, isGuideRule, voiceFact, type RuleAction } from "@/lib/rule-decisions";
import { BrandSheet } from "./brand-sheet";
import { DesignGallery, type DesignChoiceRequest } from "./design-gallery";
import { ExampleSets } from "./example-sets";
import { SourceList, type ReadReport, type SourceToRead } from "./source-list";
import { Slide, themeFromSession, themeKey, type BrandTheme } from "./proof";
import { BrandScanPreview } from "./scan-preview";
import { SocialFacts, SocialPreview } from "./social-preview";
import { JsonText } from "./code";
import { ChevronDown, Download, FileCode, FileJson, FileText, FileUp, Glyph, Pencil, Upload } from "./icons";
import { warningSentence } from "@/lib/advisor/thin";

type Example = Health["example"] | undefined;

/** `busy`: a step of the page is running; the card you are on shows a spinner in its header while it does. */
function Card(props: { n: number; title: string; state: "now" | "past" | "idle"; busy?: boolean; aside?: React.ReactNode; children: React.ReactNode }) {
  const spin = props.busy && props.state === "now";
  return (
    <section className={`card ${props.state}`}>
      <header>
        <span className="num">{props.n}</span>
        <h2>{props.title}</h2>
        {(props.aside || spin) && (
          <div className="card-aside">
            {/* a step at work: a spinner in the card's header (the voice bar or the guide says what runs) */}
            {spin && (
              <span className="run-pill" aria-hidden>
                <span className="spinner" />
              </span>
            )}
            {props.aside}
          </div>
        )}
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
      <Card n={1} title="Your company" state="now" busy={props.busy}>
        <form
          className={`row ${props.busy ? "busy" : ""}`}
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
                  <button type="button" className="link inline" disabled={props.busy} onClick={() => (props.onSubmit(s.company!.name, s.company!.website), setEditing(false))}>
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
      busy={props.busy}
      aside={
        <button className="link" onClick={() => (setName(c.name), setWebsite(c.website ?? ""), setEditing(true))}>
          <Pencil size={14} />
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
          <span className="crumb-end">
            <span className="leaf">{c.category}</span>
            <em>{Math.round(c.confidence * 100)} % sure</em>
          </span>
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
      {p.origin === "suggested" && (
        <span className="mark">
          <Glyph char="✦" size={12} />
        </span>
      )}
      {p.covered_by.length > 0 && <span className="seen">example in</span>}
    </button>
  );
  return (
    <Card n={3} title="Documents you need" state={step === "plan" ? "now" : "past"} busy={props.busy} aside={<span className="count">{selected.length} on the plan</span>}>
      <div className="docs">{selected.map(chip)}</div>
      {maybe.length > 0 && (
        <>
          <p className="sub">
            Maybe also? The guide asks about these.
            <span className="legend">
              {" "}
              <Glyph char="✦" size={12} /> = suggested for your company by the model.
            </span>
          </p>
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

// The list of web pages lives in source-list.tsx, the example sets of this company in example-sets.tsx.

export function UploadCard(props: {
  session: Session;
  busy: boolean;
  example?: Example;
  sets: ExampleInfo[];
  onUpload: (files: File[]) => void;
  onRead: (sources: SourceToRead[], report: ReadReport) => Promise<unknown> | void;
  onExample: () => void;
  onSet: (id: string) => void;
  onSetPages: (id: string) => void;
  onContinue: () => void;
  /** what /api/health says about the Instagram reader: decides whether a profile row can be read on this server */
  social?: Health["social"];
}) {
  const { files, id, step } = props.session;
  const showLabels = contextsVisible(props.session);
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  // The way on from this card, whatever is or is not in it. What the button says is what the guide will do.
  const own = files.filter((f) => !f.found_by_guide).length;
  const goOn = !files.length
    ? { label: "Continue without files", primary: false, hint: "I then have nothing to measure: your brand file will list colours, typefaces and logo as not found yet. You can add files or pages later, from any step." }
    : !own
      ? { label: "Continue with what I read on your website", primary: true, hint: "Nothing of your own yet. You can add files or pages later, from any step." }
      : { label: "That’s all I have", primary: true, hint: "On to the documents you need. You can add files or pages later, from any step." };
  // every file of a drop or a selection, not only the first
  const take = (list: FileList | null) => {
    const all = Array.from(list ?? []);
    if (all.length) props.onUpload(all);
  };
  // the built-in specimen is offered when no real set is configured as the example
  const specimen = (!props.example || props.example.name === "specimen") && !files.some((f) => f.name === "example-document.pdf");
  return (
    <Card n={2} title="Your files and pages" state={step === "upload" ? "now" : "past"} busy={props.busy} aside={files.length ? <span className="count">{files.length} measured</span> : null}>
      <div
        className={`drop ${over ? "over" : ""}`}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => (e.preventDefault(), setOver(false), take(e.dataTransfer.files))}
      >
        {/* the drop affordance itself; the whole region around it takes a drop as before */}
        <div className="drop-well">
          <span className="drop-icon" aria-hidden>
            <FileUp size={16} />
          </span>
          {/* the title on a line of its own, the description under it (the dash between them is only for a reader without styles) */}
          <p>
            <b>Drop files here</b>
            <span className="drop-dash"> — </span>
            <span className="drop-text">PDF, PowerPoint or Word: an offer, an invoice, a brand guide, a deck, a template. Messy is fine.</span>
          </p>
          <div className="row center">
            <button onClick={() => input.current?.click()} disabled={props.busy}>
              <Upload size={16} />
              Choose files
            </button>
            {specimen && (
              <button onClick={props.onExample} disabled={props.busy}>
                Use the example document
              </button>
            )}
          </div>
        </div>
        <ExampleSets sets={props.sets} session={props.session} busy={props.busy} onSet={props.onSet} onPages={props.onSetPages} />
        <input ref={input} type="file" accept="application/pdf,.pdf,.pptx,.potx,.docx,.dotx" multiple hidden onChange={(e) => (take(e.target.files), (e.target.value = ""))} />
        <SourceList session={props.session} busy={props.busy} onRead={props.onRead} social={props.social} />
        <p className="hint">
          Files stay on this laptop; pages are opened in a headless browser here. Code measures fonts and colours; a local model only labels what each one is. An Instagram profile is the
          exception: it is read by Apify, an outside service that is not on this laptop. It is sent the profile&rsquo;s name and nothing else.
        </p>
      </div>
      {files.map((f) => (
        <div className="file" key={f.id}>
          <div className="thumbs">
            {/* a social profile shows its first three post pictures here; all of them are in the panel below */}
            {(f.kind === "social" ? f.thumbs.slice(0, 3) : f.thumbs).map((t, i) => {
              const label = f.labels.find((l) => l.page === i + 1);
              return (
                <figure key={t}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/file?sessionId=${id}&name=${t}`} alt={`${f.name}, page ${i + 1}`} />
                  <figcaption title={label?.note}>
                    {f.kind !== "web" && f.kind !== "social" && <b>p.{i + 1}</b>} {label?.doc_type_label ?? (i === 0 ? "?" : "")}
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
              {f.kind === "social"
                ? `Instagram profile, ${f.social?.specimen ? "example profile, not a real account" : f.social?.via === "recording" ? "from a recorded answer" : "read from Instagram"} · social content, not a brand guide`
                : f.kind === "web"
                ? f.read_by === "firecrawl"
                  ? "your own site, as the scan of your website reads it (experiment)"
                  : f.found_by_guide
                  ? "your own site, found by the web research and read live"
                  : "web page, read live"
                : `${f.pages} ${f.pages === 1 ? "page" : "pages"} · ${(f.bytes / 1024).toFixed(0)} kB${f.picture_only ? " · pictures only, no text layer" : ""}`}
            </p>
            {showLabels && sourceLabels(f).length > 0 && (
              <p className="hint source-labels" title={Object.values(f.scope_why ?? {}).join("; ")}>
                {sourceLabels(f).join(" · ")}
              </p>
            )}
            <ul>
              {/* a profile has no pages, typefaces or stated values: it lists what it has instead */}
              {f.kind === "social" && f.social && <SocialFacts file={f} />}
              {f.kind !== "social" && (
                <>
                  {f.design_system && (
                    <li>
                      <b>{f.design_system.tokens}</b> design tokens read from its stylesheet: {f.design_system.colors} colours in {f.design_system.palettes} palettes, {f.design_system.type_styles} type styles
                      {f.design_system.components ? `, ${f.design_system.components} components` : ""}
                      {f.design_system.guidelines ? `; guidance read from ${f.design_system.guidelines} of its pages` : ""}
                    </li>
                  )}
              <li className={f.stats.colors ? undefined : "zero"}>
                <b>{f.stats.colors}</b> {f.picture_only ? "colours counted in the pixels" : "colours measured"}
              </li>
              <li className={f.picture_only || f.stats.fonts ? undefined : "zero"}>
                {f.picture_only ? (
                  "typefaces can't be read from a picture"
                ) : (
                  <>
                    <b>{f.stats.fonts}</b> typefaces measured
                  </>
                )}
              </li>
              <li className={f.stats.declared ? undefined : "zero"}>
                <b>{f.stats.declared}</b> values stated in writing
              </li>
                </>
              )}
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
          {f.social && <SocialPreview file={f} sessionId={id} />}
        </div>
      ))}
      {/* the way on, as the card's footer: after the sources it speaks of */}
      {step === "upload" && (
        <div className="go-on">
          <p className="hint">{goOn.hint}</p>
          <button className={goOn.primary ? "primary" : ""} disabled={props.busy} onClick={props.onContinue}>
            {goOn.label}
          </button>
        </div>
      )}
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
      {/* the key stands before the title, in its own place: never over the sample */}
      <span className="opt-title">
        <span className="key">{o.key}</span>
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

export function DecisionCards(props: { session: Session; busy: boolean; onChoose: (id: string, c: "A" | "B" | "both" | "neither" | "each" | "ask") => void }) {
  const { step } = props.session;
  const parked = props.session.questions.filter((q) => q.status === "parked");
  const questions = props.session.questions.filter((q) => q.status !== "parked");
  const open = questions.filter((q) => q.status === "open");
  const current = open[0];
  const theme = themeFromSession(props.session);
  return (
    <Card n={4} title="Which one is right?" state={step === "decide" ? "now" : "past"} busy={props.busy} aside={<span className={`count ${open.length ? "" : "done"}`}>{open.length ? `${open.length} to settle` : "all settled"}</span>}>
      {questions.map((q) => {
        const isCurrent = q === current;
        const done = q.status !== "open";
        const choice = q.answer?.choice;
        const promise = eachPromise(q);
        return (
          <div className={`q ${isCurrent ? "current" : ""} ${done ? "done" : ""}`} key={q.id}>
            <h3>{q.title}</h3>
            <p className="reason">{q.reason}</p>
            {q.context && <p className="reason sides">{q.context.says}</p>}
            <div className="opts">
              {q.options.map((o) => (
                <OptionTile
                  key={o.key}
                  q={q}
                  o={o}
                  chosen={choice === o.key || choice === "both" || choice === "each"}
                  rejected={done && choice !== o.key && choice !== "both" && choice !== "each"}
                  disabled={props.busy || !isCurrent}
                  theme={theme}
                  onPick={() => props.onChoose(q.id, o.key)}
                />
              ))}
            </div>
            {isCurrent && promise && <p className="reason sides">Both, on purpose: {promise}.</p>}
            {isCurrent && (
              <div className="row end">
                {promise && (
                  <button disabled={props.busy} onClick={() => props.onChoose(q.id, "each")} title={`Keeps both: ${promise}.`}>
                    Both, on purpose
                  </button>
                )}
                <button disabled={props.busy} onClick={() => props.onChoose(q.id, "both")}>
                  Both are fine
                </button>
                <button disabled={props.busy} onClick={() => props.onChoose(q.id, "neither")}>
                  Neither
                </button>
              </div>
            )}
            {done && (
              <p className={`verdict ${choice === "neither" ? "parked" : choice === "both" || choice === "each" ? "flexible" : ""}`}>
                {choice === "both" && "Either is fine: kept flexible, not checked."}
                {choice === "each" && `Both are right, each in its place: ${eachPromise(q) ?? "kept for each context"}. Nothing is flagged.`}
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

/** What a rule's status means for whoever reads the developer list: only a confirmed rule is checked. */
const RULE_STATE: Record<Rule["status"], (r: Rule) => string> = {
  confirmed: (r) => `${r.check_kind === "exact" ? "exact check" : "confirmed, read by a person first"} · v${r.version}`,
  flexible: () => "flexible, not checked",
  candidate: () => "not decided yet, not checked",
  unsure: () => "marked unsure, to review, not checked",
};

type DecideRules = (ids: string[] | "all", action: RuleAction) => void;
const decidedAt = (iso?: string) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "");

/**
 * One sentence from the guide with the owner's three answers. The answers are one control: no, unsure, yes, in
 * that order on screen and for the Tab key, the yes last and filled. An unsure rule keeps the control, so it can
 * still be confirmed or dropped; pressing "Unsure" again puts it back among the undecided ones.
 */
function GuideRuleRow({ rule: r, busy, onDecide }: { rule: Rule; busy: boolean; onDecide: DecideRules }) {
  const voice = voiceFact(r);
  const unsure = r.status === "unsure";
  return (
    <div className={`q ${r.status === "confirmed" ? "done" : "current"}`}>
      {voice ? (
        <p>
          <b>{voice.kind === "tone" ? "your tone of voice" : "who you speak to"}</b> ·{" "}
          {voice.kind === "tone" && voice.words.map((w) => <span className="sheet-chip" key={w}>{w}</span>)}
          <span className="reason">from: “{r.statement}”</span>
        </p>
      ) : (
        <p>
          <b>{String(r.check_spec.topic ?? "rule")}</b> · {r.statement}
        </p>
      )}
      <p className="reason">
        {String(r.check_spec.source_name ?? "")}
        {unsure && ` · marked unsure by ${r.unsure_by ?? "the owner"}${r.unsure_at ? `, ${decidedAt(r.unsure_at)}` : ""}`}
      </p>
      {r.status === "confirmed" ? (
        <p className="reason">
          confirmed{r.confirmed_at ? ` ${decidedAt(r.confirmed_at)}` : ""} ·{" "}
          <button className="link" disabled={busy} onClick={() => onDecide([r.id], "reopen")}>
            Reopen
          </button>
        </p>
      ) : (
        <div className="row end decide" role="group" aria-label={`${voice ? "Is this you" : "Is this a rule"}: ${r.statement.slice(0, 90)}`}>
          <button disabled={busy} onClick={() => onDecide([r.id], "drop")}>
            {voice ? "Not us" : "Not a rule"}
          </button>
          <button
            disabled={busy}
            aria-pressed={unsure}
            title={unsure ? "Marked unsure. Press again to put it back among the ones to decide." : "You cannot say yet: it is kept for review and not used as a rule."}
            onClick={() => onDecide([r.id], unsure ? "reopen" : "unsure")}
          >
            Unsure
          </button>
          <button className="primary" disabled={busy} onClick={() => onDecide([r.id], "confirm")}>
            Confirm
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Sentences from a brand guide's own text that read as rules. The owner says yes, no or "unsure" to each; nothing
 * counts before a yes. Unsure rules get their own group and do not hold up the end of the onboarding.
 */
/**
 * Every rule that is in force, in a small window that scrolls: the ones your decisions made ("use this
 * colour, avoid that one") and the confirmed sentences of your guide. Before, the whole card was hidden when
 * the sources stated no rule in words, and the rules from your decisions were shown nowhere.
 */
function RulesWindow({ rules }: { rules: Rule[] }) {
  const made = rules.filter((r) => !isGuideRule(r) && r.status === "confirmed");
  const stated = rules.filter((r) => isGuideRule(r) && r.status === "confirmed" && !voiceFact(r));
  const all = [...made.map((r) => ({ r, from: "from your decision" })), ...stated.map((r) => ({ r, from: `from ${String(r.check_spec.source_name ?? "your guide")}` }))];
  return (
    <section className="rules-window" aria-label="Rules in force">
      <h3 className="sub">Rules in force · {all.length}</h3>
      {all.length ? (
        <ol>
          {all.map(({ r, from }) => (
            <li key={r.id}>
              <span>{r.statement}</span>
              <em>{from}</em>
            </li>
          ))}
        </ol>
      ) : (
        <p className="hint">None yet. A rule appears here when you answer a decision above or confirm a sentence of your guide.</p>
      )}
    </section>
  );
}

export function GuideRulesCard(props: { session: Session; busy: boolean; onDecide: DecideRules }) {
  const { all, undecided, unsure, confirmed } = guideRulesByState(props.session.rules);
  const count = [undecided.length ? `${undecided.length} to decide` : "", unsure.length ? `${unsure.length} to review` : ""].filter(Boolean).join(", ") || `${props.session.rules.filter((r) => r.status === "confirmed").length} in force`;
  if (!all.length)
    return (
      <Card n={5} title="Your rules" state="past" aside={<span className="count">{count}</span>}>
        <p className="reason">
          Your sources state no rules in words: that needs a brand guide, a style page or a writing manual, and I read none. Add one in card 2 and its sentences are listed here for you to confirm.
        </p>
        <RulesWindow rules={props.session.rules} />
      </Card>
    );
  const groups = [
    { title: "To decide", note: "", rules: undecided },
    { title: "To review", note: "You marked these unsure. They are kept, and they are not used or exported as rules. Decide them whenever you can.", rules: unsure },
    { title: "Confirmed", note: "", rules: confirmed },
  ].filter((g) => g.rules.length);
  return (
    <Card n={5} title="Rules your guide states" state={undecided.length ? "now" : "past"} busy={props.busy} aside={<span className="count">{count}</span>}>
      <p className="reason">
        Copied word for word from your sources; each sentence names where it stands. The model only marked which sentences are rules, and which words describe your voice; you decide which ones count. If you
        cannot say yet, choose Unsure: the sentence is kept for review and does not count.
      </p>
      {groups.map((g) => (
        <section className="rule-group" key={g.title}>
          <h3 className="sub">
            {g.title} · {g.rules.length}
          </h3>
          {g.note && <p className="hint">{g.note}</p>}
          {g.rules.map((r) => (
            <GuideRuleRow rule={r} busy={props.busy} onDecide={props.onDecide} key={r.id} />
          ))}
          {g.rules === undecided && undecided.length > 1 && (
            <div className="row end">
              <button className="primary" disabled={props.busy} onClick={() => props.onDecide("all", "confirm")}>
                Confirm all {undecided.length}
              </button>
            </div>
          )}
        </section>
      ))}
      <RulesWindow rules={props.session.rules} />
    </Card>
  );
}

function isEmbeddedWindow(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("embed") === "1" || window.self !== window.top;
  } catch {
    return true;
  }
}

export function ResultCard({ session, masterBrandPath }: { session: Session; masterBrandPath?: string | null }) {
  const designMdPanelId = useId();
  const [json, setJson] = useState<string | null>(null);
  const [open, setOpen] = useState<Exclude<keyof typeof EXPORTS, "md"> | null>(null);
  const [designMdOpen, setDesignMdOpen] = useState(false);
  const [designMdText, setDesignMdText] = useState<string | null>(null);
  const [designMdLoading, setDesignMdLoading] = useState(false);
  const [designMdError, setDesignMdError] = useState<string | null>(null);
  const [designMdCopied, setDesignMdCopied] = useState(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const missing = session.plan.filter((p) => p.selected && !p.covered_by.length);
  const brandId = resolveBrandId(session);
  const platformUrl = buildPlatformHandoffUrl(session);
  const studioUrl = buildStudioHandoffUrl(session);
  const designMdFilename = resolveDesignMdFilename(session);
  const designMdDownloadHref = `/api/design-md?sessionId=${encodeURIComponent(session.id)}&download=1`;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchDesignMd = useCallback(
    async (signal?: AbortSignal) => {
      setDesignMdLoading(true);
      setDesignMdError(null);
      try {
        const res = await fetch(`/api/design-md?sessionId=${encodeURIComponent(session.id)}`, { signal });
        if (!res.ok) throw new Error(`Could not load DESIGN.md (HTTP ${res.status}).`);
        const text = await res.text();
        setDesignMdText(text);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError") return;
        setDesignMdError(err instanceof Error ? err.message : String(err));
      } finally {
        setDesignMdLoading(false);
      }
    },
    [session.id],
  );

  // Keep the DESIGN.md preview live as the session evolves (e.g. advisor fixes or depth edits).
  useEffect(() => {
    if (!designMdOpen) return;
    const ctrl = new AbortController();
    void fetchDesignMd(ctrl.signal);
    return () => ctrl.abort();
  }, [designMdOpen, session.id, session.rule_set_version, session.updated_at, fetchDesignMd]);

  const showJsonExport = async (which: Exclude<keyof typeof EXPORTS, "md">) => {
    if (open === which) return setOpen(null);
    setJson(await fetchFileText(`${EXPORTS[which].route}?sessionId=${encodeURIComponent(session.id)}`));
    setOpen(which);
  };
  const toggleDesignMd = () => {
    setDesignMdOpen((prev) => !prev);
  };

  const copyDesignMd = async () => {
    if (!designMdText) return;
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(designMdText);
      } else if (typeof document !== "undefined") {
        const ta = document.createElement("textarea");
        ta.value = designMdText;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setDesignMdCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setDesignMdCopied(false), 2200);
    } catch {
      setDesignMdError("Copy failed — select and copy from the preview below.");
    }
  };

  const handleHandoffClick = (e: React.MouseEvent<HTMLAnchorElement>, target: "platform" | "studio") => {
    if (!isEmbeddedWindow()) return;
    e.preventDefault();
    try {
      window.parent.postMessage(
        { type: "markedown:brand-updated", brand_id: brandId, brandId, navigate: target },
        "*",
      );
      window.parent.postMessage(
        { type: "markedown:navigate", target, brandId, brand_id: brandId },
        "*",
      );
    } catch {}
  };

  const designMdLineCount = designMdText ? designMdText.split("\n").length : 0;
  return (
    <Card
      n={8}
      title="Your brand file"
      state={session.step === "done" ? "now" : "idle"}
      aside={<span className="count">rule set v{session.rule_set_version}</span>}
    >
      {session.tokens.length === 0 && (
        // the owner went on without a usable source: say what this file is, before a sheet full of "not found yet"
        <p className="note warn">
          <b>{session.files.length ? "No colour and no typeface could be taken from what I read." : "No file or web page was measured."}</b> This brand file holds your company, your
          sector and your document plan. Colours, typefaces{session.files.length ? "" : ", logo"} and design systems are missing, and the file says so instead of guessing. Add a file
          or a web page on card 2 and they fill in.
          {session.advisor && <> {warningSentence(session.advisor.thin)}</>}
        </p>
      )}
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
            Review tokens, rules, and brand kit previews in Brand Platform, launch presentations in Creation Studio, or inspect your live{" "}
            <code>DESIGN.md</code> specification.
          </p>
        </div>
        <div className="result-handoff-actions">
          <a
            className="button primary handoff-cta"
            href={platformUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => handleHandoffClick(e, "platform")}
          >
            Open in Brand Platform →
          </a>
          <a
            className="button handoff-studio"
            href={studioUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => handleHandoffClick(e, "studio")}
          >
            Open in Creation Studio →
          </a>
          <button
            type="button"
            className={`handoff-preview-btn ${designMdOpen ? "active" : ""}`}
            aria-expanded={designMdOpen}
            aria-controls={designMdPanelId}
            onClick={toggleDesignMd}
          >
            {designMdOpen ? "Hide DESIGN.md" : "Preview / Copy DESIGN.md"}
          </button>
        </div>

        {designMdOpen && (
          <div id={designMdPanelId} className="design-md-panel" aria-label="Live DESIGN.md preview">
            <div className="design-md-bar">
              <div className="design-md-meta">
                <code className="design-md-file">{designMdFilename}</code>
                {designMdText && !designMdLoading && (
                  <span className="count">{designMdLineCount} lines · live</span>
                )}
                {designMdLoading && <span className="count">Refreshing…</span>}
              </div>
              <div className="design-md-actions">
                <button
                  type="button"
                  className="primary"
                  disabled={!designMdText || designMdLoading}
                  onClick={() => void copyDesignMd()}
                >
                  {designMdCopied ? "Copied ✓" : "Copy DESIGN.md"}
                </button>
                <a className="button" href={designMdDownloadHref} download={designMdFilename}>
                  Download .md
                </a>
                <button
                  type="button"
                  className="link"
                  aria-label="Close DESIGN.md preview"
                  onClick={() => setDesignMdOpen(false)}
                >
                  Close
                </button>
              </div>
            </div>
            <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
              {designMdCopied ? `${designMdFilename} copied to clipboard.` : ""}
            </div>
            {designMdError ? (
              <div className="design-md-error" role="alert">
                <span>{designMdError}</span>
                <button type="button" onClick={() => void fetchDesignMd()}>
                  Retry
                </button>
              </div>
            ) : designMdLoading && !designMdText ? (
              <p className="hint design-md-loading">Compiling live DESIGN.md specification…</p>
            ) : (
              <pre className="design-md-code" tabIndex={0} aria-label={`${designMdFilename} source`}>
                {designMdText ?? ""}
              </pre>
            )}
          </div>
        )}
      </div>

      <div className="exports">
        <div className="export">
          <h3>
            <span className="export-icon ei-json" aria-hidden>
              <FileJson size={15} stroke={1.2} />
            </span>
            master_brand.json <em>team contract</em>
          </h3>
          <p>The file behind the sheet above, as your tools read it: name, colours, typefaces and the rules you confirmed. What was not found stays empty.</p>
          <div className="row">
            <a className="button primary" href={`/api/master-brand?sessionId=${encodeURIComponent(session.id)}&download=1`}>
              <Download size={16} />
              Download
            </a>
            <button type="button" className="ghost toggle" aria-expanded={open === "master"} onClick={() => void showJsonExport("master")}>
              {open === "master" ? "Hide the file" : "Show the file (JSON)"}
              <ChevronDown size={14} />
            </button>
          </div>
          {masterBrandPath && <p className="hint">Also kept up to date at {masterBrandPath}.</p>}
        </div>
        <div className="export">
          <h3>
            <span className="export-icon ei-full" aria-hidden>
              <FileText size={15} stroke={1.2} />
            </span>
            Full brand file <em>evidence and rules</em>
          </h3>
          <p>
            Everything behind it: {session.evidence.length} evidence rows, {session.tokens.length} tokens with their scores, {session.rules.length} rules, every
            question and answer.
          </p>
          <div className="row">
            <a className="button" href={`/api/profile?sessionId=${encodeURIComponent(session.id)}&download=1`}>
              <Download size={16} />
              Download
            </a>
            <button type="button" className="ghost toggle" aria-expanded={open === "full"} onClick={() => void showJsonExport("full")}>
              {open === "full" ? "Hide the file" : "Show the file (JSON)"}
              <ChevronDown size={14} />
            </button>
          </div>
        </div>
        <div className="export">
          <h3>
            <span className="export-icon ei-md" aria-hidden>
              <FileCode size={15} stroke={1.2} />
            </span>
            DESIGN.md <em>for AI agents</em>
          </h3>
          <p>
            The same brand in the open DESIGN.md format: exact values on top, how to use them below. Only values from your sources become tokens; anything still open is listed
            under Known Gaps. Each document&apos;s own DESIGN.md is with its design above.
          </p>
          <div className="row">
            <a className="button" href={designMdDownloadHref} download={designMdFilename}>
              <Download size={16} />
              Download .md
            </a>
            <button
              type="button"
              className="ghost toggle"
              aria-expanded={designMdOpen}
              aria-controls={designMdPanelId}
              onClick={toggleDesignMd}
            >
              {designMdOpen ? "Hide preview" : "Preview / Copy"}
              <ChevronDown size={14} />
            </button>
          </div>
        </div>
      </div>
      {open && json && (
        <pre className="json" aria-label={EXPORTS[open].label}>
          <JsonText text={json} />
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
                <code>{r.id}</code>{" "}
                <span>
                  {r.statement} <em>{RULE_STATE[r.status](r)}</em>
                </span>
              </p>
            ))}
          </div>
        )}
      </details>
    </Card>
  );
}

// ------------------------------------------------------------------------------- 6 design systems

/**
 * One design system per planned document: a picture of each, its facts next to it, and the files.
 * `onChoose`: the owner picked another value for a part of a picture (or took a pick back); resolves true once saved.
 */
export function DesignSystemsCard({ session, path, onChoose, busy }: { session: Session; path?: string | null; onChoose?: (request: DesignChoiceRequest) => Promise<boolean>; busy?: boolean }) {
  const planned = session.plan.filter((p) => p.selected).length;
  return (
    <Card n={6} title="Design systems" state={session.step === "done" ? "now" : "idle"} aside={<span className="count">{planned} {planned === 1 ? "document" : "documents"}</span>}>
      <DesignGallery session={session} path={path} onChoose={onChoose} busy={busy} />
    </Card>
  );
}
