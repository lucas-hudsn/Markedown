import { useEffect, useRef, useState } from "react";
import { applyPending, type Pending } from "@/lib/brand";
import type { LiveThinking, Message, ToolCallSummary } from "@/lib/copilot";
import type { MasterBrand } from "@/lib/types";
import type { VoiceState } from "@/lib/voice";
import { ChatMarkdown } from "./ChatMarkdown";
import type { Page } from "./Dashboard";
import { ImagePreview } from "./ImagePreview";

const GENERAL = ["Which artifact is least on-brand?", "What’s missing from our brand file?", "Check our accent color contrast"];
const SUGGESTIONS: Partial<Record<Page, string[]>> = {
  "Brand kit": ["What’s missing from our brand file?", "Draft a tone of voice and target audience", "Is our accent color accessible?"],
  Memory: ["What’s missing from our brand file?", "Add a rule to cap bullets at 4 per slide", "Show our presentation design system"],
};

function MicIcon({ off }: { off?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      {off && <path d="M4 4l16 16" />}
    </svg>
  );
}

function ActivityDropdown({
  tools,
  refs,
  live,
  label,
}: {
  tools?: ToolCallSummary[];
  refs?: string[];
  live?: boolean;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const toolCount = tools?.length ?? 0;
  const refCount = refs?.length ?? 0;
  if (!live && toolCount === 0 && refCount === 0) return null;

  const parts: string[] = [];
  if (toolCount > 0) parts.push(`${toolCount} tool${toolCount === 1 ? "" : "s"}`);
  if (refCount > 0) parts.push(`${refCount} source${refCount === 1 ? "" : "s"}`);
  const summary = label ?? (parts.join(" · ") || "Activity");

  return (
    <div className="trace" data-open={open}>
      <button
        type="button"
        className="plain trace-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {live && <span className="thinking-spinner" aria-hidden="true" />}
        <span className="trace-label">{summary}</span>
        {live && parts.length > 0 && <span className="trace-meta">({parts.join(" · ")})</span>}
        <span className="trace-caret" aria-hidden="true">{open ? "▾" : "▸"}</span>
      </button>

      {open && (
        <div className="trace-body">
          {toolCount > 0 && (
            <div className="chips" style={{ gap: 4 }}>
              {tools!.map((t, idx) => (
                <span
                  className={`tag ${t.status === "running" ? "tag-neutral" : t.ok ? "tag-accent-2" : "tag-accent"}`}
                  key={`${t.name}-${idx}`}
                >
                  {t.status === "running" ? "…" : t.ok ? "✓" : "!"} {t.name}
                </span>
              ))}
            </div>
          )}
          {refCount > 0 && (
            <div className="chips" style={{ gap: 4 }}>
              {refs!.map((r) => (
                <span className="tag tag-neutral" key={r}>{r}</span>
              ))}
            </div>
          )}
          {live && toolCount === 0 && refCount === 0 && (
            <div className="muted" style={{ fontSize: 11 }}>Waiting for tool calls…</div>
          )}
        </div>
      )}
    </div>
  );
}

interface Props {
  brand: MasterBrand;
  pending: Pending;
  page: Page;
  messages: Message[];
  thinking: LiveThinking | null;
  modelLabel: string;
  scopes: Record<string, boolean>;
  onToggleScope: (k: string) => void;
  draft: string;
  onDraft: (v: string) => void;
  onAsk: (q: string) => void;
  onClear: () => void;
  voice: VoiceState;
  voiceOn: boolean;
  onToggleVoice: () => void;
  onMic: () => void;
  onCollapse: () => void;
  overlay: boolean;
}

function imageStatusFor(url: string, brand: MasterBrand, pending: Pending): "Draft" | "Published" | undefined {
  for (const entry of Object.values(pending)) {
    if (entry.to === url) return "Draft";
    if (Array.isArray(entry.to) && entry.to.includes(url)) return "Draft";
  }
  const a = brand.visuals.assets;
  if (a.logo_light === url || a.logo_dark === url || a.favicon === url || a.generated_assets.includes(url)) {
    return "Published";
  }
  return undefined;
}

export function Copilot({
  brand,
  pending,
  page,
  messages,
  thinking,
  modelLabel,
  scopes,
  onToggleScope,
  draft,
  onDraft,
  onAsk,
  onClear,
  voice,
  voiceOn,
  onToggleVoice,
  onMic,
  onCollapse,
  overlay,
}: Props) {
  const scroll = useRef<HTMLDivElement>(null);
  const busy = thinking !== null;
  const hasVoice = voice.mode !== "text";
  const viewBrand = applyPending(brand, pending);

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages, thinking, voice.partial]);

  const keys = Object.keys(scopes);
  const on = keys.filter((k) => scopes[k]).length;

  const voiceStatus = voice.speaking
    ? "Speaking — click mic to interrupt"
    : voice.listening
      ? "Listening… just talk"
      : voice.micOn
        ? "Mic ready"
        : null;

  return (
    <aside className="side" data-overlay={overlay} data-screen-label="Copilot">
      <div className="side-head" style={{ alignItems: "center", padding: "14px 16px" }}>
        <div className="logo-mark logo-mark-dark">m</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Copilot</div>
          <div className="muted" style={{ fontSize: 11 }}>
            {modelLabel} · {hasVoice ? (voice.mode === "gradium" ? "Gradium voice" : "Browser voice") : "Text"}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          title={voiceOn ? "Turn voice off" : "Turn voice on"}
          onClick={onToggleVoice}
        >
          {voiceOn ? "Voice on" : "Voice off"}
        </button>
        {messages.length > 1 && (
          <button className="btn btn-ghost btn-sm" title="Clear chat history" disabled={busy} onClick={onClear}>Clear</button>
        )}
        <button className="btn btn-secondary btn-icon" title="Collapse" onClick={onCollapse}>›</button>
      </div>

      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--color-divider)", display: "flex", flexDirection: "column", gap: 8 }}>
        <div className="eyebrow">Context · {on} of {keys.length} sources</div>
        <div className="chips">
          {keys.map((k) => (
            <button className="plain scope" key={k} aria-pressed={scopes[k]} onClick={() => onToggleScope(k)}>{k}</button>
          ))}
        </div>
      </div>

      <div ref={scroll} className="side-body" style={{ gap: 14 }}>
        {messages.map((m, i) => {
          const attachedUrls = m.images?.length ? new Set(m.images.map((img) => img.url)) : undefined;
          return (
            <div className="msg" data-from={m.from} key={i}>
              <div className="bubble">
                {m.from === "agent" ? <ChatMarkdown text={m.text} hideImageUrls={attachedUrls} brand={viewBrand} /> : m.text}
              </div>
              {m.images && m.images.length > 0 && (
                <div className="chat-img-grid">
                  {m.images.map((img, idx) => (
                    <ImagePreview
                      key={`${img.url}-${idx}`}
                      src={img.url}
                      alt={img.label}
                      caption={img.label}
                      badge={imageStatusFor(img.url, brand, pending)}
                      darkBg={img.kind === "logo_dark"}
                    />
                  ))}
                </div>
              )}
              {m.from === "agent" && <ActivityDropdown tools={m.tools} refs={m.refs} />}
            </div>
          );
        })}
        {voice.partial && (
          <div className="msg" data-from="user">
            <div className="bubble bubble-partial">{voice.partial} …</div>
          </div>
        )}
        {thinking && (
          <div className="msg" data-from="agent">
            <ActivityDropdown
              live
              label={thinking.status}
              tools={thinking.tools}
              refs={thinking.refs}
            />
          </div>
        )}
      </div>

      {messages.length < 3 && (
        <div style={{ padding: "0 16px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
          {(SUGGESTIONS[page] ?? GENERAL).map((q) => (
            <button className="plain suggest" key={q} onClick={() => onAsk(q)}>{q}</button>
          ))}
        </div>
      )}

      <form
        className="side-foot"
        style={{ display: "flex", flexDirection: "column", alignItems: "stretch", gap: 6 }}
        onSubmit={(ev) => {
          ev.preventDefault();
          onAsk(draft);
        }}
      >
        {voice.error && <div className="voice-msg voice-msg-err">{voice.error}</div>}
        {voiceStatus && !voice.error && <div className="voice-msg">{voiceStatus}</div>}
        <div className="composer">
          {hasVoice && (
            <button
              type="button"
              className="plain mic-btn"
              data-active={voice.micOn}
              data-speaking={voice.speaking}
              data-listening={voice.listening}
              style={{ ["--level" as string]: voice.level }}
              aria-pressed={voice.micOn}
              aria-label={voice.speaking ? "Interrupt Copilot" : voice.micOn ? "Mute microphone" : "Start voice"}
              title={voice.speaking ? "Interrupt Copilot" : voice.micOn ? "Mute microphone" : "Talk to Copilot"}
              onClick={onMic}
            >
              <MicIcon off={!voice.micOn && !voice.speaking} />
            </button>
          )}
          <input
            className="input"
            value={draft}
            disabled={busy}
            onChange={(ev) => onDraft(ev.target.value)}
            placeholder={voice.listening ? "Listening… or type here" : "Ask about your brand, files, or request edits…"}
            aria-label="Message Copilot"
          />
          <button type="submit" className="btn btn-dark" disabled={busy || !draft.trim()}>Send</button>
        </div>
      </form>
    </aside>
  );
}
