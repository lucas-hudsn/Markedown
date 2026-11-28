"use client";

import { useEffect, useRef, useState } from "react";
import type { VoiceState } from "@/lib/client/voice";
import type { Health, ModelCall, Session } from "@/lib/types";

export function GuidePanel(props: {
  session: Session;
  voice: VoiceState;
  busy: string | null;
  voiceOn: boolean;
  setVoiceOn: (v: boolean) => void;
  onSay: (text: string) => void;
  onMic: () => void;
  onStop: () => void;
  onReplay: (lines: string[]) => void;
}) {
  const { session, voice, busy } = props;
  const [text, setText] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const turns = session.transcript;

  // the guide's latest turn: every line since the user last spoke
  let from = turns.length;
  while (from > 0 && turns[from - 1].who === "guide") from--;
  const latest = turns.slice(from).map((t) => t.text);
  const earlier = turns.slice(0, from);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [turns.length]);

  const state = busy ? "thinking" : voice.speaking ? "speaking" : voice.listening ? "listening" : "idle";
  const status = busy
    ? busy
    : voice.speaking
      ? "Speaking"
      : voice.listening
        ? "Listening … just talk"
        : voice.mode === "text"
          ? "Your turn · type below"
          : "Your turn · turn the mic on, or type";

  return (
    <section className="guide">
      <div className="guide-head">
        <div className={`orb ${state}`} style={{ ["--level" as string]: voice.level }} aria-hidden>
          <span />
          <span />
          <span />
        </div>
        <div>
          <h2>Your guide</h2>
          <p className={`status-line ${state}`}>{status}</p>
        </div>
        <label className="switch small" title="Guide speaks out loud">
          <input type="checkbox" checked={props.voiceOn} onChange={(e) => props.setVoiceOn(e.target.checked)} />
          <span>Voice</span>
        </label>
      </div>

      <div className="talk" ref={log}>
        {earlier.map((t, i) => (
          <p key={i} className={`turn from-${t.who}`}>
            {t.who === "user" && t.via === "voice" && <span className="via">said</span>}
            {t.text}
          </p>
        ))}
        {latest.length > 0 && (
          <div className="turn from-guide latest">
            {latest.map((l, i) => (
              <p key={i}>{l}</p>
            ))}
          </div>
        )}
        {voice.partial && <p className="turn from-user partial">{voice.partial} …</p>}
        {busy && (
          <p className="turn from-guide thinking">
            <i />
            <i />
            <i />
          </p>
        )}
      </div>

      {voice.error && <p className="voice-error">{voice.error}</p>}

      <form
        className="say"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim() || busy) return;
          props.onSay(text.trim());
          setText("");
        }}
      >
        {voice.mode !== "text" && (
          <button type="button" className={`mic ${voice.micOn ? "on" : ""}`} onClick={props.onMic} title={voice.micOn ? "Turn the microphone off" : "Turn the microphone on"} aria-pressed={voice.micOn}>
            <MicIcon />
          </button>
        )}
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholderFor(session)} aria-label="Answer the guide" />
        {voice.speaking ? (
          <button type="button" onClick={props.onStop}>
            Stop
          </button>
        ) : (
          <button className="primary" disabled={!text.trim() || !!busy}>
            Send
          </button>
        )}
      </form>
      {voice.mode !== "text" && !voice.speaking && latest.length > 0 && !busy && (
        <button className="link replay" onClick={() => props.onReplay(latest)}>
          Say that again
        </button>
      )}
    </section>
  );
}

function placeholderFor(s: Session): string {
  if (s.step === "company") return "e.g. “We’re Mustermann Präzisionstechnik”";
  if (s.step === "plan") return "e.g. “Yes, and we also need a safety data sheet”";
  if (s.step === "decide") return "e.g. “A”, or “the one from the brand guide”";
  if (s.step === "upload") return "e.g. “example”, or “finish”";
  return "Ask or tell the guide something";
}

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

// ----------------------------------------------------------------------------------- inspector

export function Inspector({ session, health }: { session: Session; health: Health | null }) {
  const calls = [...session.model_calls].reverse();
  const total = calls.reduce((s, c) => s + c.ms, 0);
  return (
    <section className="inspector">
      <header>
        <h2>Model calls</h2>
        <span>
          {calls.length} on the Spark{health ? ` (${health.spark.url})` : ""} · {(total / 1000).toFixed(1)} s
        </span>
      </header>
      {calls.length === 0 && <p className="hint">Every call to a local model shows up here: which model, how long, the prompt and the raw answer.</p>}
      {calls.map((c) => (
        <Call key={c.id} c={c} />
      ))}
    </section>
  );
}

function Call({ c }: { c: ModelCall }) {
  return (
    <details className={`call ${c.ok ? "" : "failed"}`}>
      <summary>
        <code>{c.model}</code>
        <span className="purpose">{c.purpose}</span>
        <span className="ms">{(c.ms / 1000).toFixed(1)} s</span>
      </summary>
      <dl>
        <dt>Ran on</dt>
        <dd>
          {c.host} · {new Date(c.at).toLocaleTimeString()}
          {c.load_ms ? ` · model load ${(c.load_ms / 1000).toFixed(1)} s` : ""}
          {c.eval_tokens ? ` · ${c.eval_tokens} tokens out` : ""}
          {c.images ? ` · ${c.images} page image` : ""}
        </dd>
        {c.system && (
          <>
            <dt>System</dt>
            <dd>
              <pre>{c.system}</pre>
            </dd>
          </>
        )}
        <dt>Prompt</dt>
        <dd>
          <pre>{c.prompt}</pre>
        </dd>
        <dt>{c.ok ? "Answer" : "Error"}</dt>
        <dd>
          <pre>{c.ok ? c.output : c.error}</pre>
        </dd>
      </dl>
    </details>
  );
}
