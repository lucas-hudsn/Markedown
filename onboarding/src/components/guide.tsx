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
  onReplay: (lines: string[]) => void;
}) {
  const { session, voice, busy } = props;
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  const log = useRef<HTMLDivElement>(null);
  const turns = session.transcript;

  // the guide's latest turn: every line since the user last spoke
  let from = turns.length;
  while (from > 0 && turns[from - 1].who === "guide") from--;
  const latest = turns.slice(from).map((t) => t.text);
  const earlier = turns.slice(0, from);

  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [turns.length, voice.partial]);

  const hasVoice = voice.mode !== "text";
  const state = busy ? "thinking" : voice.speaking ? "speaking" : voice.listening ? "listening" : "idle";
  const stateBadge =
    state === "thinking"
      ? "Thinking"
      : state === "speaking"
        ? "Speaking"
        : state === "listening"
          ? "Listening"
          : hasVoice
            ? voice.micOn
              ? "Ready"
              : "Muted"
            : "Text mode";

  // One button does everything: talk, interrupt, mute.
  const headline = busy
    ? "Thinking …"
    : voice.speaking
      ? "Speaking"
      : voice.listening
        ? "Listening · just talk"
        : voice.micOn
          ? "Microphone ready"
          : "Tap the orb to talk";
  const hint = busy
    ? busy
    : voice.speaking
      ? "Tap the orb to interrupt."
      : voice.listening
        ? "I answer when you pause. Tap to mute."
        : "Hands-free turn-taking — no need to press send.";
  const showTyping = !hasVoice || typing || !!voice.error;
  const clampedLevel = Math.max(0, Math.min(1, Number.isFinite(voice.level) ? voice.level : 0));

  return (
    <section className={`guide state-${state}`}>
      <div className="guide-head">
        <div className="guide-title-block">
          <div className="guide-title-row">
            <h2>Your guide</h2>
            <span className={`guide-state-pill ${state}`} aria-live="polite">
              <i aria-hidden />
              {stateBadge}
            </span>
          </div>
          <p className={`status-line ${state}`}>
            {hasVoice ? (voice.mode === "gradium" ? "Voice · Gradium realtime" : "Voice · browser fallback") : "Voice off · type your answers"}
          </p>
        </div>
        <label className="switch small" title="Turn the guide's voice and the microphone on or off">
          <input type="checkbox" checked={props.voiceOn} onChange={(e) => props.setVoiceOn(e.target.checked)} />
          <span>Voice</span>
        </label>
      </div>

      <div className="talk" ref={log}>
        {earlier.map((t, i) => (
          <p key={i} className={`turn from-${t.who}`}>
            {t.who === "user" && t.via === "voice" && <span className="via">Voice</span>}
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
          <div className="turn from-guide thinking" aria-label="Guide is thinking">
            <i />
            <i />
            <i />
          </div>
        )}
      </div>

      {voice.error && <p className="voice-error">{voice.error}</p>}

      {hasVoice && (
        <div className={`voicebar ${state}`}>
          <button
            type="button"
            className={`mic-big ${state} ${voice.micOn ? "on" : ""}`}
            style={{ ["--level" as string]: clampedLevel }}
            onClick={props.onMic}
            aria-pressed={voice.micOn}
            aria-label={voice.speaking ? "Interrupt the guide" : voice.micOn ? "Mute the microphone" : "Turn the microphone on"}
          >
            <span className="mic-halo" aria-hidden />
            <span className="mic-core" aria-hidden>
              {state === "thinking" ? (
                <span className="dots">
                  <i />
                  <i />
                  <i />
                </span>
              ) : state === "speaking" ? (
                <span className="wave-bars">
                  <i />
                  <i />
                  <i />
                </span>
              ) : (
                <MicIcon off={!voice.micOn} />
              )}
            </span>
          </button>
          <div className="voicebar-text">
            <strong>{headline}</strong>
            <span>{hint}</span>
          </div>
        </div>
      )}

      {showTyping ? (
        <form
          className="say"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim() || busy) return;
            props.onSay(text.trim());
            setText("");
          }}
        >
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholderFor(session)} aria-label="Answer the guide" autoFocus={typing} />
          <button className="primary" disabled={!text.trim() || !!busy}>
            Send
          </button>
        </form>
      ) : (
        <div className="guide-links">
          <button type="button" className="link" onClick={() => setTyping(true)}>
            Type instead
          </button>
          {!voice.speaking && latest.length > 0 && !busy && (
            <button type="button" className="link" onClick={() => props.onReplay(latest)}>
              Say that again
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function placeholderFor(s: Session): string {
  if (s.step === "company") return "e.g. “We’re Mustermann Präzisionstechnik”";
  if (s.step === "upload") return "e.g. a web address, or “continue” if you have no files";
  if (s.step === "plan") return "e.g. “Yes, and we also need a safety data sheet”";
  if (s.step === "decide") return "e.g. “A”, or “the one from the brand guide”";
  return "Ask or tell the guide something";
}

function MicIcon({ off }: { off?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  );
}

// ----------------------------------------------------------------------------------- inspector

export function Inspector({ session, health }: { session: Session; health: Health | null }) {
  const calls = [...session.model_calls].reverse();
  const totalMs = Math.round(calls.reduce((s, c) => s + c.ms, 0));
  const totalTokens = calls.reduce((s, c) => s + (c.eval_tokens ?? 0), 0);
  const provider = health?.provider === "spark" ? "spark" : "gemini";
  const providerLabel = provider === "gemini" ? "Gemini" : "Spark";
  const providerTitle =
    provider === "gemini"
      ? "Active model provider: Google Gemini API"
      : `Active model provider: Local Spark${health ? ` (${health.spark.url})` : ""}`;

  return (
    <details className="inspector">
      <summary className="inspector-summary">
        <span className="inspector-title">
          <svg className="inspector-chevron" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M6 3.5L10.5 8 6 12.5" />
          </svg>
          <span className="inspector-heading">Model calls</span>
          <span className={`provider-pill ${provider}`} title={providerTitle}>
            {providerLabel}
          </span>
        </span>
        <span className="inspector-badges">
          <span className="ins-badge">{calls.length}</span>
          <span className="ins-badge ms">{totalMs.toLocaleString()} ms</span>
          {totalTokens > 0 && <span className="ins-badge tok">{totalTokens.toLocaleString()} tok</span>}
        </span>
      </summary>
      <div className="inspector-body">
        {calls.length === 0 ? (
          <p className="hint inspector-empty">Every model call shows up here: model name, latency in ms, output tokens, prompt and raw answer.</p>
        ) : (
          calls.map((c) => <Call key={c.id} c={c} />)
        )}
      </div>
    </details>
  );
}

function Call({ c }: { c: ModelCall }) {
  return (
    <details className={`call ${c.ok ? "" : "failed"}`}>
      <summary>
        <code>{c.model}</code>
        <span className="purpose">{c.purpose}</span>
        <span className="call-metrics">
          <span className="call-badge ms">{Math.round(c.ms).toLocaleString()} ms</span>
          {typeof c.eval_tokens === "number" && c.eval_tokens > 0 && (
            <span className="call-badge tok">{c.eval_tokens.toLocaleString()} tok</span>
          )}
        </span>
      </summary>
      <dl>
        <dt>Ran on</dt>
        <dd>
          {c.host} · {new Date(c.at).toLocaleTimeString()}
          {c.load_ms ? ` · model load ${Math.round(c.load_ms).toLocaleString()} ms` : ""}
          {c.eval_tokens ? ` · ${c.eval_tokens.toLocaleString()} tokens out` : ""}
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
