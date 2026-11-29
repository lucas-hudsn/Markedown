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
    ? "One moment"
    : voice.speaking
      ? "Speaking"
      : voice.listening
        ? "Listening. Just talk."
        : voice.micOn
          ? "Microphone on"
          : "Press the mic and talk";
  const hint = busy
    ? busy
    : voice.speaking
      ? "Press the mic to interrupt."
      : voice.listening
        ? "I answer when you stop. Press the mic to mute."
        : "You don't need to press anything to send.";
  const showTyping = !hasVoice || typing || !!voice.error;

  return (
    <section className="guide">
      <div className="guide-head">
        <span className="guide-mark" aria-hidden>
          <AudioLines size={16} stroke={1.2} />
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
            {/* with voice on, the voice bar below says what is running */}
            {!hasVoice && <span className="thinking-text">{busy}</span>}
          </p>
        )}
      </div>

      {/* with the voice bar shown, the error stands inside it (one box instead of two) */}
      {voice.error && !hasVoice && <p className="voice-error">{voice.error}</p>}

      {hasVoice && (
        <div className={`voicebar ${state} ${voice.error ? "blocked" : ""}`}>
          <button
            type="button"
            className={`mic-big ${state} ${voice.micOn ? "on" : ""}`}
            style={{ ["--level" as string]: voice.level }}
            onClick={props.onMic}
            aria-pressed={voice.micOn}
            aria-label={voice.speaking ? "Interrupt the guide" : voice.micOn ? "Mute the microphone" : "Turn the microphone on"}
          >
            {state === "thinking" ? (
              <span className="dots">
                <i />
                <i />
                <i />
              </span>
            ) : (
              <MicIcon off={!!voice.error} />
            )}
          </button>
          <div className="voicebar-text">
            <strong>{headline}</strong>
            <span>{hint}</span>
          </div>
          {/* the same words, its first sentence as the bar's title and the rest under it, like the bar's own two lines */}
          {voice.error && <VoiceError text={voice.error} />}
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
            <span className="sr-only">Send</span>
          </button>
        </form>
      ) : (
        <div className="guide-links">
          <button className="link" onClick={() => setTyping(true)}>
            <Keyboard size={14} />
            Type instead
          </button>
          {!voice.speaking && latest.length > 0 && !busy && (
            <button className="link" onClick={() => props.onReplay(latest)}>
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

function VoiceError({ text }: { text: string }) {
  const at = text.search(/[.!?]\s/);
  const head = at > 0 ? text.slice(0, at + 1) : text;
  const rest = at > 0 ? text.slice(at + 2) : "";
  return (
    <p className="voice-error">
      <strong>{head}</strong>
      {rest && (
        <>
          {" "}
          <span>{rest}</span>
        </>
      )}
    </p>
  );
}

/** The mic, struck through only when the browser refused it: idle is not "muted". */
function MicIcon({ off }: { off?: boolean }) {
  return off ? <MicOff size={16} stroke={1.25} /> : <Mic size={16} stroke={1.25} />;
}

// ----------------------------------------------------------------------------------- inspector

export function Inspector({ session, health }: { session: Session; health: Health | null }) {
  const calls = [...session.model_calls].reverse();
  const total = calls.reduce((s, c) => s + c.ms, 0);
  const hostSummary =
    health?.provider === "gemini" ? "via Gemini" : `on the Spark${health ? ` (${health.spark.url})` : ""}`;
  return (
    <section className="inspector">
      {/* the count as a badge, the time as quiet meta; where the models run is in the tooltip (and read out) */}
      <header>
        <h2>Model calls</h2>
        <span className="count">{calls.length}</span>
        <span className="insp-meta" title={`${calls.length} ${hostSummary}`}>
          <span className="sr-only">{hostSummary} · </span>
          {(total / 1000).toFixed(1)} s
        </span>
      </header>
      {calls.length === 0 && <p className="hint">Every model call shows up here: which model, how long, the prompt and the raw answer.</p>}
      {/* one model for every call: it is named once, in the first row, and the other rows leave it out */}
      {calls.map((c, i) => (
        <Call key={c.id} c={c} same={i > 0 && c.model === calls[i - 1].model} />
      ))}
    </section>
  );
}

function Call({ c, same }: { c: ModelCall; same?: boolean }) {
  return (
    <details className={`call ${c.ok ? "" : "failed"} ${same ? "same-model" : ""}`}>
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
