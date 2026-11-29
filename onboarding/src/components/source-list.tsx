"use client";

// The web pages of card 2 as one list: type or paste an address, press Enter, it becomes a row; the field
// clears and keeps the focus for the next one. One button reads every row. This replaces two forms ("read
// page" and "find my brand pages") that asked the owner to choose a path before they had typed anything.
// What an address is and how a paste is cut up is decided in src/lib/source-input.ts, not here.
// An Instagram profile ("@name" or its address) is a row like any other and is read by the same button; whether
// this server can read one (an Apify key, or a recording of that profile) comes from /api/health.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { addRows, addSummary, labelOf, parseSource, parseSourceInput, readKeys, sourceKey, splitSourceInput, type Incoming, type PageOutcome, type SourceKind, type SourceRow } from "@/lib/source-input";
import { instagramCandidates, notAProfile } from "@/lib/social/handle";
import type { Health, Session } from "@/lib/types";
import { Glyph, RefreshCw, Search, X } from "./icons";

/** What the reading reports back per address: that it has started, or how it ended. */
export type ReadReport = (event: { input: string; state: "reading" } | PageOutcome) => void;
export type SourceToRead = { kind: SourceKind; url: string };

/** One result of POST /api/discover (src/lib/discover.ts). */
type Found = { url: string; kind: string; title: string; why: string; gated: boolean; measurable: boolean };

const STATE_TEXT: Record<SourceRow["state"], string> = {
  new: "to read",
  waiting: "waiting",
  reading: "reading …",
  read: "read ✓",
  have: "already read ✓",
  failed: "not read",
  blocked: "cannot be read here",
};

/** "page", "profile", or "source" for a mix: what the button and the status line call the rows. */
const nounOf = (rows: { kind: SourceKind }[], n: number) => {
  const profiles = rows.filter((r) => r.kind === "instagram").length;
  const word = profiles === rows.length ? "profile" : profiles ? "source" : "page";
  return n === 1 ? word : `${word}s`;
};

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./i, "");
  } catch {
    return "";
  }
};

/** A reason in words, with the names of settings and files in it set as code (the words stay exactly as they are). */
function Setting({ text }: { text: string }) {
  const parts = text.split(/(\b[A-Z][A-Z0-9]*_[A-Z0-9_]+(?:=[\w-]+)?|onboarding\/\.env\.local)/);
  if (parts.length === 1) return <>{text}</>;
  return <>{parts.map((p, i) => (i % 2 ? <code key={i}>{p}</code> : p))}</>;
}

export function SourceList(props: {
  session: Session;
  busy: boolean;
  /** Reads the rows one after the other and reports on each. Resolves when the whole click is done. */
  onRead: (sources: SourceToRead[], report: ReadReport) => Promise<unknown> | void;
  /** The kinds this build can read. */
  canRead?: SourceKind[];
  /** What /api/health says about the Instagram reader. Missing (not loaded yet): the server decides when a row is read. */
  social?: Health["social"];
}) {
  const { session, busy, social } = props;
  const canRead = useMemo(() => props.canRead ?? (["page", "instagram"] as SourceKind[]), [props.canRead]);
  // Why a profile cannot be read on this server, said on the row before anyone presses "Read": what to do about it.
  const profileBlock = useCallback(
    (key: string): string | undefined => {
      if (!social || !key.startsWith("instagram:")) return undefined;
      if ((social.mode === "live" && social.key) || social.recorded.includes(key.slice("instagram:".length))) return undefined;
      return social.key
        ? "This setup is in demo mode and has no saved copy of this profile. Ask the person who runs your Markedown setup to switch to live reading."
        : "Reading Instagram is not switched on for this setup yet. Ask the person who runs your Markedown setup to turn it on, or drop in a file instead.";
    },
    [social],
  );
  const [rows, setRows] = useState<SourceRow[]>([]);
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [looking, setLooking] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const field = useRef<HTMLInputElement>(null);
  // The list is changed from key presses and from the answers of running requests. All changes go through
  // `update`, which works on the latest list, so an answer that arrives while the owner types is not lost.
  const latest = useRef<SourceRow[]>([]);
  const dismissed = useRef(new Set<string>()); // rows the owner removed: not proposed a second time
  const fieldId = useId();
  const hintId = useId();
  const update = useCallback((change: (rows: SourceRow[]) => SourceRow[]) => {
    latest.current = change(latest.current);
    setRows(latest.current);
  }, []);

  const read = useMemo(() => readKeys(session.files), [session.files]);
  const company = session.company;
  const site = company?.website ?? company?.research.website;

  // The company's own website and the brand pages the web research found are proposed as rows, as far as they
  // are not read yet. A row that was read some other way (said to the guide, say) is marked as read.
  useEffect(() => {
    const proposed: Incoming[] = [];
    if (site) proposed.push({ source: parseSource(site), origin: "website", note: "your website" });
    for (const p of company?.research.brand_pages ?? []) proposed.push({ source: parseSource(p.url), origin: "research", note: "found by the web research" });
    // An Instagram profile the company's own site links to, or the web research found under the company's name.
    // A proposal only: it is read, and paid for, when the owner leaves it in and presses "Read".
    for (const c of instagramCandidates(company, session.social_links)) {
      const source = parseSource(c.url);
      proposed.push({ source, origin: "research", note: `Instagram · ${c.note}`, blocked: source.ok ? profileBlock(source.key) : undefined });
    }
    // The link in the bio of a profile that was read, when it leads to the company's own site.
    for (const f of session.files) if (f.social?.external_url && f.social.site_match === "match") proposed.push({ source: parseSource(f.social.external_url), origin: "research", note: `the link in the bio of @${f.social.handle}` });
    update((old) => {
      const marked = old
        .map((r) => ((r.state === "new" || r.state === "failed") && read.has(r.id) ? { ...r, state: "have" as const, reason: undefined } : r))
        // a profile that was listed as unreadable before the setup was known, or before a key was added
        .map((r) => (r.kind === "instagram" && r.state === "blocked" && !profileBlock(r.id) ? { ...r, state: "new" as const, reason: undefined } : r));
      return addRows(marked, proposed.filter((p) => p.source.ok && !dismissed.current.has(p.source.key)), read, { canRead }).rows;
    });
  }, [site, company, session.social_links, session.files, read, canRead, update, profileBlock]);

  /** Adds what was typed or pasted. Pieces that are not addresses stay in the field, with the reason said below it. */
  const add = (input: string) => {
    const parsed = parseSourceInput(input);
    if (!parsed.length) return;
    const result = addRows(latest.current, parsed.map((source) => ({ source, origin: "typed" as const, blocked: source.ok ? (profileBlock(source.key) ?? notAProfile(source.url)) : undefined })), read, { canRead });
    for (const r of result.added) dismissed.current.delete(r.id);
    update(() => result.rows);
    setStatus(addSummary(result));
    setText(result.invalid.map((i) => i.input).join(" "));
  };

  const remove = (id: string) => {
    const row = latest.current.find((r) => r.id === id);
    if (!row || row.state === "waiting" || row.state === "reading") return;
    dismissed.current.add(id);
    update((old) => old.filter((r) => r.id !== id));
    setStatus(`Removed ${row.label}.`);
    field.current?.focus(); // the button that had the focus is gone
  };

  const start = async (ids: string[]) => {
    const targets = latest.current.filter((r) => ids.includes(r.id) && (r.state === "new" || r.state === "failed"));
    if (!targets.length || busy) return;
    const idOf = new Map(targets.map((r) => [r.url, r.id]));
    update((old) => old.map((r) => (idOf.has(r.url) ? { ...r, state: "waiting", reason: undefined } : r)));
    setStatus(`Reading ${targets.length === 1 ? targets[0].label : `${targets.length} ${nounOf(targets, targets.length)}, one after the other`} …`);
    let done = 0;
    let failed = 0;
    try {
      await props.onRead(
        targets.map((r) => ({ kind: r.kind, url: r.url })),
        (event) => {
          const id = idOf.get(event.input);
          if (!id) return;
          if (event.state === "reading") return update((old) => old.map((r) => (r.id === id ? { ...r, state: "reading" } : r)));
          if (event.state === "failed") failed++;
          else done++;
          // an address that forwarded somewhere else says where it ended up
          const landed = event.state !== "failed" && event.url && sourceKey(event.url) !== id ? `read as ${labelOf(event.url)}` : undefined;
          update((old) => old.map((r) => (r.id === id ? { ...r, state: event.state, reason: event.state === "failed" ? event.reason : undefined, note: landed ?? r.note } : r)));
        },
      );
    } finally {
      // a row the click never reached (the request broke off) can be asked for again
      update((old) => old.map((r) => (idOf.has(r.url) && (r.state === "waiting" || r.state === "reading") ? { ...r, state: "failed", reason: "The request broke off before this page was read." } : r)));
      const left = targets.length - done - failed;
      setStatus(
        [done ? `${done} ${nounOf(targets, done)} read.` : "", failed + left ? `${failed + left} not read: the reason is next to ${failed + left === 1 ? "it" : "each"}, with “Try again”.` : ""].filter(Boolean).join(" ") ||
          "Nothing was read.",
      );
    }
  };

  // "Look for more brand pages": the site search of before, as one quiet link. What it finds becomes rows.
  const lookOn = site ?? rows.find((r) => r.kind === "page")?.url;
  const domain = lookOn ? host(/^https?:\/\//i.test(lookOn) ? lookOn : `https://${lookOn}`) : "";
  const look = async () => {
    if (!lookOn) return;
    setLooking(true);
    setNotes([]);
    setStatus(`Looking for brand pages on ${domain} …`);
    try {
      const res = await fetch("/api/discover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: session.id, url: lookOn }) });
      const data = (await res.json().catch(() => ({}))) as { error?: string; domain?: string; sources?: Found[]; notes?: string[]; requests?: number };
      if (!res.ok) throw new Error(data.error ?? `The search failed (HTTP ${res.status}).`);
      const found = data.sources ?? [];
      const incoming: Incoming[] = found.map((s) => ({
        source: parseSource(s.url),
        origin: "discovered",
        note: `${s.kind.replace(/-/g, " ")}${s.title ? `, “${s.title.slice(0, 50)}”` : ""} · ${s.why}`,
        blocked: s.gated ? "It is behind a login. Export it as a PDF and drop it in." : !s.measurable ? "It is a file. Download it and drop it in." : undefined,
      }));
      const result = addRows(latest.current, incoming.filter((i) => i.source.ok && !dismissed.current.has(i.source.key)), read, { canRead });
      update(() => result.rows);
      const toRead = result.added.filter((r) => r.state === "new").length;
      const listed = result.added.length - toRead;
      setNotes(data.notes ?? []);
      setStatus(
        `Found ${found.length} ${found.length === 1 ? "address" : "addresses"} on ${data.domain ?? domain}, in ${data.requests ?? 0} requests. ` +
          (result.added.length
            ? `${toRead} added to read${listed ? `, ${listed} listed that I cannot open` : ""}. Remove what I should leave out.`
            : "All of them are already in the list or read."),
      );
    } catch (err) {
      setStatus(`${err instanceof Error ? err.message : "The search failed."} You can still type addresses yourself.`);
    }
    setLooking(false);
  };

  const toRead = rows.filter((r) => r.state === "new");
  const running = rows.some((r) => r.state === "waiting" || r.state === "reading");
  // what is left in the field was not taken, and the line under it says why: drawn as an error until it is edited
  const invalid = !!text.trim() && text.split(/\s+/).some((piece) => piece && status.includes(`“${piece.slice(0, 40)}”`));

  return (
    <div className="src-box">
      <label htmlFor={fieldId}>Web pages and Instagram profiles I should read</label>
      <p className="hint" id={hintId}>
        Type or paste an address and press Enter. Add as many as you like: your homepage, your brand portal, a press page, or your Instagram as @name.
      </p>
      <input
        ref={field}
        id={fieldId}
        type="text"
        inputMode="url"
        enterKeyHint="enter"
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        placeholder="yourcompany.com/brand or @yourcompany"
        value={text}
        aria-describedby={hintId}
        className={invalid ? "invalid" : undefined}
        onChange={(e) => {
          const v = e.target.value;
          // a space or a comma after a complete address adds it, so a row of addresses can be typed in one go
          if (/[\s,;]$/.test(v)) {
            const parsed = parseSourceInput(v);
            if (parsed.length && parsed.every((p) => p.ok)) return add(v);
          }
          setText(v);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            if (text.trim()) add(text);
          } else if (e.key === "Backspace" && !text && rows.length) {
            // an empty field: Backspace takes the last row back
            const last = [...rows].reverse().find((r) => r.state !== "waiting" && r.state !== "reading");
            if (last) (e.preventDefault(), remove(last.id));
          }
        }}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData("text");
          if (splitSourceInput(pasted).length < 2) return; // one address: it lands in the field, Enter adds it
          e.preventDefault();
          add(`${text} ${pasted}`);
        }}
      />
      {/* what just happened, in words: shown, and read out by a screen reader */}
      <p className={`hint src-status ${invalid ? "field-error" : looking || running ? "thinking" : ""}`} role="status" aria-live="polite">
        {status}
      </p>
      {rows.length > 0 && (
        <ul className="src-list" aria-label="Pages and profiles in the list">
          {rows.map((r) => (
            <li key={r.id} className={`src ${r.state}`}>
              <span className="src-what">
                <a href={r.url} target="_blank" rel="noreferrer">
                  {r.label}
                </a>
                {r.note && (
                  <span className="count" title={r.note}>
                    <span className="src-sep"> · </span>
                    {r.note}
                  </span>
                )}
              </span>
              {/* the state as a status pill: its glyph leads (check, spinner, clock, cross), the words follow */}
              <span className="src-state">
                {STATE_TEXT[r.state].endsWith(" ✓") && <Glyph char="✓" size={10} />}
                <span className="src-state-t">{STATE_TEXT[r.state].replace(/ ✓$/, "")}</span>
              </span>
              {/* the reason under the row; in the markup it comes before the buttons, so it is read out first */}
              {r.reason && (
                <span className="src-reason">
                  <span className="sr-only">: </span>
                  <Setting text={r.reason} />
                </span>
              )}
              {r.state === "failed" && (
                <button type="button" className="link" disabled={busy} onClick={() => void start([r.id])} aria-label={`Try ${r.label} again`}>
                  <RefreshCw size={12} />
                  Try again
                </button>
              )}
              {r.state !== "waiting" && r.state !== "reading" && (
                <button type="button" className="link src-remove" onClick={() => remove(r.id)} aria-label={`Remove ${r.label} from the list`}>
                  <X size={14} stroke={1.1} />
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {/* the list's footer: look for more on the left, read on the right */}
      <div className="src-foot">
        {(toRead.length > 0 || running) && (
          <div className="row center">
            <button type="button" className="primary" disabled={busy || !toRead.length} onClick={() => void start(toRead.map((r) => r.id))}>
              {running && <span className="spinner" aria-hidden />}
              {running ? "Reading …" : `Read ${toRead.length === 1 ? `this ${nounOf(toRead, 1)}` : `these ${toRead.length} ${nounOf(toRead, toRead.length)}`}`}
            </button>
          </div>
        )}
        {domain && (
          <p className="hint">
            <button type="button" className="link raised" disabled={busy || looking} onClick={() => void look()}>
              {looking ? <span className="spinner" aria-hidden /> : <Search size={14} />}
              {looking ? `Looking on ${domain} …` : `Look for more brand pages on ${domain}`}
            </button>
          </p>
        )}
      </div>
      {notes.map((n) => (
        <p className="hint" key={n}>
          {n}
        </p>
      ))}
    </div>
  );
}
