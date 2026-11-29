import { ArrowUp, Check, ChevronDown, ChevronRight, CircleAlert, CornerDownRight, FileText, ImagePlus, Mic, MicOff, PanelRightClose, RotateCcw, Sparkle, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { applyPending, type Pending } from "@/lib/brand";
import type { ChatImageAttachment, LiveThinking, Message, ToolCallSummary } from "@/lib/copilot";
import type { MasterBrand } from "@/lib/types";
import type { VoiceState } from "@/lib/voice";
import { ChatMarkdown } from "./ChatMarkdown";
import type { Page } from "./Dashboard";
import { Icon } from "./Icon";
import { ImagePreview } from "./ImagePreview";
import { CopilotStage } from "./Illustrations";

const MAX_CHAT_IMAGES = 4;
const MAX_RAW_FILE_BYTES = 15 * 1024 * 1024;
const RESIZE_THRESHOLD_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_DIM = 1600;
const SUPPORTED_IMAGE_RE = /\.(png|jpe?g|webp|gif|svg)$/i;
const SUPPORTED_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/svg+xml"]);

function isSupportedImageFile(file: File): boolean {
  return SUPPORTED_MIMES.has(file.type) || (!file.type && SUPPORTED_IMAGE_RE.test(file.name));
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read image")));
    reader.onerror = () => reject(new Error(`Could not read ${file.name || "image"}`));
    reader.readAsDataURL(file);
  });
}

function rasterizeOrScale(dataUrl: string, mimeType: string, isSvg: boolean): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || (isSvg ? 1024 : 0);
      const natH = img.naturalHeight || (isSvg ? 1024 : 0);
      if (!natW || !natH) {
        reject(new Error("Could not decode image dimensions."));
        return;
      }
      const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(natW, natH));
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Canvas unavailable."));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      const outMime = mimeType === "image/jpeg" ? "image/jpeg" : "image/png";
      resolve(canvas.toDataURL(outMime, outMime === "image/jpeg" ? 0.88 : undefined));
    };
    img.onerror = () => reject(new Error("Could not decode image."));
    img.src = dataUrl;
  });
}

async function fileToChatImage(file: File): Promise<ChatImageAttachment> {
  if (!isSupportedImageFile(file)) {
    throw new Error("Only image files (PNG, JPG, WebP, GIF, SVG) can be attached.");
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error(`"${file.name || "Image"}" is too large (max 15 MB).`);
  }
  const rawUrl = await readFileAsDataUrl(file);
  const isSvg = file.type === "image/svg+xml" || /\.svg$/i.test(file.name);
  const url = isSvg || file.size > RESIZE_THRESHOLD_BYTES ? await rasterizeOrScale(rawUrl, file.type, isSvg) : rawUrl;
  return {
    url,
    label: file.name || "reference.png",
    kind: "reference",
  };
}

function hasFileTransfer(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  return Array.from(dt.types).includes("Files");
}

const GENERAL = ["Which artifact is least on-brand?", "What’s missing from our brand file?", "Check our accent color contrast"];
const SUGGESTIONS: Partial<Record<Page, string[]>> = {
  "Brand kit": ["What’s missing from our brand file?", "Draft a tone of voice and target audience", "Is our accent color accessible?"],
  Memory: ["What’s missing from our brand file?", "Add a rule to cap bullets at 4 per slide", "Show our presentation design system"],
};

function MicIcon({ off }: { off?: boolean }) {
  return <Icon icon={off ? MicOff : Mic} size={16} />;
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
  // a failed tool shows on the collapsed summary too, not only inside the open trace
  const failed = tools?.filter((t) => t.status !== "running" && !t.ok).length ?? 0;

  return (
    <div className="trace" data-open={open}>
      <button
        type="button"
        className="plain trace-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {live && <span className="thinking-spinner" aria-hidden="true" />}
        {!live && failed > 0 && <span className="trace-fail-dot" aria-hidden="true" />}
        <span className="trace-label">{summary}</span>
        {live && parts.length > 0 && <span className="trace-meta">({parts.join(" · ")})</span>}
        {!live && failed > 0 && <span className="trace-failed">· {failed} failed</span>}
        <span className="trace-caret" aria-hidden="true"><Icon icon={open ? ChevronDown : ChevronRight} size={12} /></span>
      </button>

      {open && (
        <div className="trace-body">
          {toolCount > 0 && (
            <div className="chips chips-tight">
              {tools!.map((t, idx) => (
                <span
                  className={`tag ${t.status === "running" || t.ok ? "tag-neutral" : "tag-red"}`}
                  key={`${t.name}-${idx}`}
                >
                  {t.status === "running" ? (
                    <span className="thinking-spinner" aria-hidden="true" />
                  ) : (
                    <Icon icon={t.ok ? Check : CircleAlert} size={12} />
                  )}
                  {t.name}
                </span>
              ))}
            </div>
          )}
          {refCount > 0 && (
            <div className="chips chips-tight">
              {refs!.map((r) => (
                <span className="tag tag-neutral" key={r}><Icon icon={FileText} size={12} />{r}</span>
              ))}
            </div>
          )}
          {live && toolCount === 0 && refCount === 0 && (
            <div className="muted trace-empty">Waiting for tool calls…</div>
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
  onAsk: (q: string, images?: ChatImageAttachment[]) => void;
  onClear: () => void;
  voice: VoiceState;
  voiceOn: boolean;
  onToggleVoice: () => void;
  onMic: () => void;
  onCollapse: () => void;
  overlay: boolean;
}

function imageStatusFor(url: string, brand: MasterBrand): "Saved" | undefined {
  const a = brand.visuals.assets;
  if (
    a.logo_light === url ||
    a.logo_dark === url ||
    a.favicon === url ||
    a.hero_images.includes(url) ||
    a.generated_assets.includes(url)
  ) {
    return "Saved";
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const [attachments, setAttachments] = useState<ChatImageAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const busy = thinking !== null;
  const hasVoice = voice.mode !== "text";
  const viewBrand = applyPending(brand, pending);
  const canSend = !busy && (draft.trim().length > 0 || attachments.length > 0);

  useEffect(() => {
    if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
  }, [messages, thinking, voice.partial]);

  const addFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    setAttachError(null);

    const remaining = MAX_CHAT_IMAGES - attachments.length;
    if (remaining <= 0) {
      setAttachError(`Up to ${MAX_CHAT_IMAGES} reference images per message.`);
      return;
    }

    const errors: string[] = [];
    const added: ChatImageAttachment[] = [];
    for (const file of files.slice(0, remaining)) {
      try {
        added.push(await fileToChatImage(file));
      } catch (err) {
        errors.push(err instanceof Error ? err.message : "Could not attach image.");
      }
    }
    if (files.length > remaining) {
      errors.push(`Only the first ${MAX_CHAT_IMAGES} reference images were kept.`);
    }
    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added].slice(0, MAX_CHAT_IMAGES));
    }
    if (errors.length > 0) {
      setAttachError(errors[0]);
    }
  };

  const removeAttachment = (idx: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
    setAttachError(null);
  };

  const submitMessage = () => {
    if (!canSend) return;
    const toSend = attachments.length > 0 ? attachments : undefined;
    setAttachments([]);
    setAttachError(null);
    onAsk(draft, toSend);
  };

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
    <aside
      className="side"
      data-overlay={overlay}
      data-dragging={dragging}
      data-screen-label="Copilot"
      onDragEnter={(ev) => {
        if (!hasFileTransfer(ev.dataTransfer)) return;
        ev.preventDefault();
        dragDepth.current += 1;
        setDragging(true);
      }}
      onDragOver={(ev) => {
        if (!hasFileTransfer(ev.dataTransfer)) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(ev) => {
        if (!hasFileTransfer(ev.dataTransfer)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(ev) => {
        if (!hasFileTransfer(ev.dataTransfer)) return;
        ev.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        void addFiles(ev.dataTransfer.files);
      }}
    >
      {dragging && (
        <div className="side-drop-overlay" aria-hidden="true">
          <div className="side-drop-card">
            <span className="empty-icon"><Icon icon={ImagePlus} size={20} /></span>
            <div className="side-drop-title">Drop image as reference</div>
            <div className="side-drop-hint">PNG, JPG, WebP, GIF, or SVG · up to {MAX_CHAT_IMAGES} images</div>
          </div>
        </div>
      )}
      <div className="side-head">
        <span className="copilot-tile" aria-hidden="true"><Icon icon={Sparkle} size={14} /></span>
        <div className="side-head-text">
          {/* the model and voice engine live in the title's tooltip, not in the chrome */}
          <div className="side-title" title={`${modelLabel} · ${hasVoice ? (voice.mode === "gradium" ? "Gradium voice" : "Browser voice") : "Text"}`}>Copilot</div>
        </div>
        {/* one anatomy for every header control: 28px ghost icon buttons with a tooltip */}
        <button
          type="button"
          className="btn btn-ghost btn-icon head-icon voice-toggle"
          data-tooltip={voiceOn ? "Voice on" : "Voice off"}
          aria-label={voiceOn ? "Turn voice off" : "Turn voice on"}
          aria-pressed={voiceOn}
          onClick={onToggleVoice}
        >
          <Icon icon={voiceOn ? Volume2 : VolumeX} size={14} />
          <span className="sr-only">{voiceOn ? "Voice on" : "Voice off"}</span>
        </button>
        {messages.length > 1 && (
          <button className="btn btn-ghost btn-icon head-icon" data-tooltip="Clear chat" aria-label="Clear chat history" disabled={busy} onClick={onClear}>
            <Icon icon={RotateCcw} size={14} />
            <span className="sr-only">Clear</span>
          </button>
        )}
        <button className="btn btn-ghost btn-icon head-icon" data-tooltip={overlay ? "Close" : "Collapse"} aria-label="Collapse Copilot" onClick={onCollapse}>
          <Icon icon={overlay ? X : PanelRightClose} size={14} />
        </button>
      </div>

      <div className="side-context">
        <div className="side-context-top">
          <div className="eyebrow">Context · {on} of {keys.length} sources</div>
        </div>
        <div className="chips">
          {keys.map((k) => (
            <button className="plain scope" key={k} aria-pressed={scopes[k]} onClick={() => onToggleScope(k)}>
              {scopes[k] && <Icon icon={Check} size={12} />}
              {k}
            </button>
          ))}
        </div>
      </div>

      <div ref={scroll} className="side-body" style={{ gap: 14 }}>
        {messages.map((m, i) => {
          const attachedUrls = m.images?.length ? new Set(m.images.map((img) => img.url)) : undefined;
          const isError = m.from === "agent" && m.text.startsWith("Error:");
          // the red callout already says "error": the message itself starts after the prefix
          const shown = isError ? m.text.replace(/^Error:\s*/, "") : m.text;
          return (
            <div className="msg" data-from={m.from} key={i}>
              {m.text.trim().length > 0 && (
                <div className={isError ? "bubble bubble-error" : "bubble"}>
                  {isError && <Icon icon={CircleAlert} size={14} />}
                  {m.from === "agent" ? <ChatMarkdown text={shown} hideImageUrls={attachedUrls} brand={viewBrand} /> : m.text}
                </div>
              )}
              {m.images && m.images.length > 0 && (
                <div className="chat-img-grid">
                  {m.images.map((img, idx) => (
                    <ImagePreview
                      key={`${img.url}-${idx}`}
                      src={img.url}
                      alt={img.label}
                      caption={img.label}
                      badge={img.kind === "reference" ? "Reference" : imageStatusFor(img.url, brand)}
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
        {messages.length <= 1 && !thinking && !voice.partial && <CopilotStage scopes={scopes} />}
      </div>

      {messages.length < 3 && (
        <div className="side-suggest">
          {(SUGGESTIONS[page] ?? GENERAL).map((q) => (
            <button className="plain suggest" key={q} onClick={() => onAsk(q)}>
              <Icon icon={CornerDownRight} size={14} />
              {q}
            </button>
          ))}
        </div>
      )}

      <form
        className="side-foot side-foot-composer"
        onSubmit={(ev) => {
          ev.preventDefault();
          submitMessage();
        }}
      >
        {attachError && (
          <div className="voice-msg voice-msg-err" role="alert">
            <Icon icon={CircleAlert} size={12} />
            <span>{attachError}</span>
          </div>
        )}
        {voice.error && <div className="voice-msg voice-msg-err">{voice.error}</div>}
        {voiceStatus && !voice.error && <div className="voice-msg">{voiceStatus}</div>}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
          multiple
          hidden
          onChange={(ev) => {
            if (ev.target.files) void addFiles(ev.target.files);
            ev.target.value = "";
          }}
        />
        <div className="composer composer-stacked">
          {/* the draft's images sit inside the composer, above the message line: 56px thumbnails, the file name
              in the tooltip, a small × chip on the corner */}
          {attachments.length > 0 && (
            <div className="attach-strip" aria-label="Attached reference images">
              {attachments.map((img, idx) => (
                <div className="attach-card" key={`${img.label}-${idx}`} title={img.label}>
                  <ImagePreview src={img.url} alt={img.label} compact />
                  <button
                    type="button"
                    className="plain attach-remove"
                    aria-label={`Remove ${img.label}`}
                    title="Remove image"
                    onClick={() => removeAttachment(idx)}
                  >
                    <Icon icon={X} size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {!hasVoice && (
            // voice off: the mic keeps its slot as a disabled ghost, so the attach button never jumps
            <button type="button" className="plain mic-btn" disabled aria-hidden="true" tabIndex={-1} title="Voice is off">
              <MicIcon off />
            </button>
          )}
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
              <MicIcon />
            </button>
          )}
          <button
            type="button"
            className="plain attach-btn"
            disabled={busy || attachments.length >= MAX_CHAT_IMAGES}
            aria-label="Attach reference image"
            title="Attach reference image (or drag & drop)"
            onClick={() => fileInputRef.current?.click()}
          >
            <Icon icon={ImagePlus} size={16} />
          </button>
          <input
            className="input"
            value={draft}
            disabled={busy}
            onChange={(ev) => onDraft(ev.target.value)}
            onPaste={(ev) => {
              const imgFiles = Array.from(ev.clipboardData.files).filter(isSupportedImageFile);
              if (imgFiles.length > 0) {
                ev.preventDefault();
                void addFiles(imgFiles);
              }
            }}
            placeholder={
              attachments.length > 0
                ? "Describe how to use this image (e.g. generate light logo)…"
                : voice.listening
                  ? "Listening… or type here"
                  : "Ask about your brand, drop an image, or request edits…"
            }
            aria-label="Message Copilot"
          />
          <button type="submit" className="btn btn-accent composer-send" disabled={!canSend} aria-label="Send" title="Send">
            <Icon icon={ArrowUp} size={14} />
            <span className="sr-only">Send</span>
          </button>
        </div>
      </form>
    </aside>
  );
}
