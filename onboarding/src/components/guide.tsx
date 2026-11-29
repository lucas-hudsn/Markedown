"use client";

import { useEffect, useRef, useState } from "react";
import type { VoiceState } from "@/lib/client/voice";
import type { Health, ModelCall, Session } from "@/lib/types";
import { ArrowUp, AudioLines, Keyboard, Mic, MicOff, RotateCcw } from "./icons";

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
        <span className="guide-mark" aria-hidden>
          <AudioLines size={14} />
        </span>
        <div>
          <h2>Your guide</h2>
          <p className="status-line">{hasVoice ? (voice.mode === "gradium" ? "Voice · Gradium realtime" : "Voice · browser") : "Voice is off · type your answers"}</p>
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
          <p className="turn from-guide thinking">
            {/* the guide at work: the purple running tile (the class stays: it is also the walk's busy signal) */}
            <span className="run-pill" aria-hidden>
              <span className="spinner" />
            </span>
          </p>
        )}
      </div>

      {voice.error && <p className="voice-error">{voice.error}</p>}

      {hasVoice && (
        <div className={`voicebar ${state} ${voice.error ? "blocked" : ""}`}>
          <button
            type="button"
            className={`mic-big ${state} ${voice.micOn ? "on" : ""}`}
            style={{ ["--level" as string]: clampedLevel }}
            onClick={props.onMic}
            aria-pressed={voice.micOn}
            aria-label={voice.speaking ? "Interrupt the guide" : voice.micOn ? "Mute the microphone" : "Turn the microphone on"}
          >
            {state === "thinking" ? (
              <span className="spinner" aria-hidden />
            ) : (
              <MicIcon off={!voice.micOn && !voice.speaking} />
            )}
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
          <button className="primary send" disabled={!text.trim() || !!busy}>
            <ArrowUp size={14} />
            Send
          </button>
        </form>
      ) : (
        <div className="guide-links">
          <button type="button" className="link" onClick={() => setTyping(true)}>
            <Keyboard size={14} />
            Type instead
          </button>
          {!voice.speaking && latest.length > 0 && !busy && (
            <button type="button" className="link" onClick={() => props.onReplay(latest)}>
              <RotateCcw size={14} />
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

/** The mic, struck through while it is off. */
function MicIcon({ off }: { off?: boolean }) {
  return off ? <MicOff size={16} stroke={1.25} /> : <Mic size={16} stroke={1.25} />;
}

// ----------------------------------------------------------------------------------- inspector

export function Inspector({ session, health }: { session: Session; health: Health | null }) {
  const calls = [...session.model_calls].reverse();
  const total = calls.reduce((s, c) => s + c.ms, 0);
  const totalTokens = calls.reduce((s, c) => s + (c.eval_tokens ?? 0), 0);
  const hostSummary =
    health?.provider === "spark"
      ? `on the Spark${health ? ` (${health.spark.url})` : ""}`
      : "via Gemini";

  return (
    <section className="inspector">
      {/* the count as a badge, then where the models run and how long they took, as quiet meta */}
      <header>
        <h2>Model calls</h2>
        <span className="count">{calls.length}</span>
        <span className="insp-meta">
          {hostSummary} · {(total / 1000).toFixed(1)} s{totalTokens > 0 ? ` · ${totalTokens.toLocaleString()} tok` : ""}
        </span>
      </header>
      {calls.length === 0 && <p className="hint">Every model call shows up here: which model, how long, the prompt and the raw answer.</p>}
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
