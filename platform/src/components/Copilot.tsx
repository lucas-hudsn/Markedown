import { useEffect, useRef } from "react";
import { ACTION_LABEL, type CopilotAction, type Message } from "@/lib/copilot";
import type { Page } from "./Dashboard";

const GENERAL = ["Which artifact is least on-brand?", "What’s missing from our brand file?", "Generate a sales proposal"];
const SUGGESTIONS: Partial<Record<Page, string[]>> = {
  "Brand kit": ["What’s missing from our brand file?", "Suggest a tone of voice", "Is our accent color accessible?"],
  Memory: ["What’s missing from our brand file?", "Is our accent color accessible?", "Generate a one-pager"],
};

interface Props {
  page: Page;
  messages: Message[];
  typing: boolean;
  scopes: Record<string, boolean>;
  onToggleScope: (k: string) => void;
  draft: string;
  onDraft: (v: string) => void;
  onAsk: (q: string) => void;
  onAction: (a: CopilotAction) => void;
  onCollapse: () => void;
  overlay: boolean;
}

export function Copilot({ page, messages, typing, scopes, onToggleScope, draft, onDraft, onAsk, onAction, onCollapse, overlay }: Props) {
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages, typing]);

  const keys = Object.keys(scopes);
  const on = keys.filter((k) => scopes[k]).length;

  return (
    <aside className="side" data-overlay={overlay} data-screen-label="Copilot">
      <div className="side-head" style={{ alignItems: "center", padding: "14px 16px" }}>
        <div className="logo-mark logo-mark-dark">m</div>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>Copilot</div>
          <div className="muted" style={{ fontSize: 11 }}>Brand Advisor · gemini-2.5-pro</div>
        </div>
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
        {messages.map((m, i) => (
          <div className="msg" data-from={m.from} key={i}>
            <div className="bubble">{m.text}</div>
            {m.refs && m.refs.length > 0 && (
              <div className="chips" style={{ gap: 4 }}>
                {m.refs.map((r) => <span className="tag tag-neutral" key={r}>{r}</span>)}
              </div>
            )}
            {m.action && (
              <button className="btn btn-secondary btn-sm" style={{ fontWeight: 700 }} onClick={() => onAction(m.action!)}>
                {ACTION_LABEL[m.action]}
              </button>
            )}
          </div>
        ))}
        {typing && <div className="muted" style={{ fontSize: 12 }}>Reading context…</div>}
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
        style={{ display: "block" }}
        onSubmit={(ev) => {
          ev.preventDefault();
          onAsk(draft);
        }}
      >
        <div className="composer">
          <input className="input" value={draft} onChange={(ev) => onDraft(ev.target.value)} placeholder="Ask about your brand, files, artifacts…" aria-label="Message Copilot" />
          <button type="submit" className="btn btn-dark">Send</button>
        </div>
      </form>
    </aside>
  );
}
