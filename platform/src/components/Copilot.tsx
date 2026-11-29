import {
  AlertCircle,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Compass,
  CornerDownRight,
  ExternalLink,
  FileText,
  FolderOpen,
  ImagePlus,
  Layers,
  Mic,
  MicOff,
  PanelRightClose,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkle,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyPending, type Pending } from "@/lib/brand";
import {
  buildGuidedInterviewQueue,
  computeLiveReadiness,
  consumePendingGuidedInterview,
  formatPipelineBadgeLabel,
  formatToolOutcome,
  formatWorkflowStatusLabel,
  getGuidedInterviewItemForPillar,
  GUIDED_INTERVIEW_EVENT,
  GUIDED_INTERVIEW_THRESHOLD,
  isAwaitingApprovalStatus,
  normalizeEnginePreviewUrl,
  quickPromptsForPage,
  summarizeToolOutcomes,
  workflowStatusTone,
  type ChatImageAttachment,
  type LiveThinking,
  type Message,
  type ToolCallSummary,
  type ToolOutcomeMeta,
  type WorkflowRunCard,
} from "@/lib/copilot";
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

function MicIcon({ off }: { off?: boolean }) {
  return <Icon icon={off ? MicOff : Mic} size={16} />;
}

function ToolOutcomeIcon({ meta }: { meta: ToolOutcomeMeta }) {
  if (meta.running) return <span className="thinking-spinner" aria-hidden="true" />;
  if (!meta.ok) return <AlertCircle size={11} strokeWidth={2.2} aria-hidden="true" />;
  if (meta.category === "advisor") return <Compass size={11} strokeWidth={2.1} aria-hidden="true" />;
  if (meta.category === "pipeline") return <Sparkles size={11} strokeWidth={2.1} aria-hidden="true" />;
  if (meta.category === "guardrail") return <ShieldCheck size={11} strokeWidth={2.1} aria-hidden="true" />;
  if (meta.category === "visual") return <Wand2 size={11} strokeWidth={2.1} aria-hidden="true" />;
  if (meta.category === "builder") return <CheckCircle2 size={11} strokeWidth={2.1} aria-hidden="true" />;
  return <Layers size={11} strokeWidth={2.1} aria-hidden="true" />;
}

function ToolOutcomePills({
  tools,
  onlyFeatured = false,
}: {
  tools?: ToolCallSummary[];
  onlyFeatured?: boolean;
}) {
  const outcomes = summarizeToolOutcomes(tools, onlyFeatured);
  if (outcomes.length === 0) return null;

  return (
    <div className="cp-tool-outcomes" aria-label="Copilot tool outcomes">
      {outcomes.map((item) => (
        <span
          key={item.key}
          className="cp-tool-pill"
          data-tone={item.tone}
          data-running={item.running || undefined}
          title={item.ok ? item.label : `${item.label} (tool error)`}
        >
          <ToolOutcomeIcon meta={item} />
          <span>{item.label}</span>
          {item.count > 1 && <span className="cp-tool-pill-count">×{item.count}</span>}
        </span>
      ))}
    </div>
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
  if (toolCount > 0) parts.push(`${toolCount} action${toolCount === 1 ? "" : "s"}`);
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
        <span className="trace-caret" aria-hidden="true"><Icon icon={open ? ChevronDown : ChevronRight} size={12} /></span>
      </button>

      {open && (
        <div className="trace-body">
          {toolCount > 0 && (
            <div className="chips chips-tight">
              {tools!.map((t, idx) => {
                const meta = formatToolOutcome(t);
                return (
                  <span
                    className="cp-tool-pill"
                    data-tone={meta.tone}
                    data-running={meta.running || undefined}
                    key={`${t.name}-${idx}`}
                  >
                    <ToolOutcomeIcon meta={meta} />
                    <span>{meta.label}</span>
                  </span>
                );
              })}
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

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function cleanText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractRunCompositeScore(runObj: Record<string, unknown> | null): number | null {
  if (!runObj) return null;
  const decisionObj = asRecord(runObj.decision);
  if (typeof decisionObj?.composite_score === "number" && Number.isFinite(decisionObj.composite_score)) {
    return Math.max(0, Math.min(100, Math.round(decisionObj.composite_score)));
  }
  const validationObj = asRecord(runObj.validation);
  if (typeof validationObj?.deterministic_score === "number" && Number.isFinite(validationObj.deterministic_score)) {
    return Math.max(0, Math.min(100, Math.round(validationObj.deterministic_score)));
  }
  return null;
}

function criticScoreTone(score: number): "sage" | "amber" | "terracotta" {
  if (score >= 85) return "sage";
  if (score >= 70) return "amber";
  return "terracotta";
}

function WorkflowRunCardView({
  card,
  onNavigate,
  onRefreshArtifacts,
  onUpdateWorkflowRun,
}: {
  card: WorkflowRunCard;
  onNavigate?: (page: Page) => void;
  onRefreshArtifacts?: () => Promise<unknown>;
  onUpdateWorkflowRun?: (
    runId: string,
    patch: Partial<WorkflowRunCard>,
    opts?: { syncArtifact?: boolean; activityNote?: string },
  ) => void | Promise<void>;
}) {
  const [localPatch, setLocalPatch] = useState<Partial<WorkflowRunCard> | null>(null);
  const [submitting, setSubmitting] = useState<"approve" | "revise" | null>(null);
  const [reviseOpen, setReviseOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [saveAsRule, setSaveAsRule] = useState(false);
  const [feedbackNote, setFeedbackNote] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const current = localPatch ? { ...card, ...localPatch } : card;
  const statusTone = workflowStatusTone(current.status);
  const statusLabel = formatWorkflowStatusLabel(current.status);
  const pipelineLabel = formatPipelineBadgeLabel(current.pipelineType);
  const previewHref = normalizeEnginePreviewUrl(current.previewUrl);

  const submitDecision = async (decision: "approve" | "revise") => {
    if (submitting) return;
    const trimmedFeedback = feedback.trim();
    if (decision === "revise" && !trimmedFeedback) {
      setActionError("Enter revision instructions before sending.");
      return;
    }

    setSubmitting(decision);
    setActionError(null);
    setFeedbackNote(null);

    try {
      const payload =
        decision === "approve"
          ? {
              action: "approve",
              decision: "approve",
              feedback: "",
              persist_as_brand_rule: false,
            }
          : {
              action: "revise",
              decision: "revise",
              feedback: trimmedFeedback,
              persist_as_brand_rule: saveAsRule,
              save_as_rule: saveAsRule,
            };

      const res = await fetch(`/api/engine/api/workflows/runs/${encodeURIComponent(current.runId)}/respond`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = asRecord(await res.json().catch(() => null));
      if (!res.ok) {
        const errMsg =
          cleanText(data?.detail) ||
          cleanText(data?.error) ||
          `Workflow ${decision} failed (HTTP ${res.status}).`;
        setActionError(errMsg);
        return;
      }

      const runObj = asRecord(data?.run) ?? data;
      const finalObj = asRecord(runObj?.final_payload);
      const draftObj = asRecord(runObj?.draft_payload);
      const decisionObj = asRecord(runObj?.decision);

      const rawStatus =
        cleanText(runObj?.status) ??
        cleanText(data?.status) ??
        (decision === "approve" ? "approved" : current.status);
      const nextAwaiting = isAwaitingApprovalStatus(rawStatus);
      const nextStatus = decision === "approve" && !nextAwaiting ? "Approved & Published ✓" : rawStatus;
      const nextScore = extractRunCompositeScore(runObj) ?? current.compositeScore;
      const rawPreview =
        cleanText(runObj?.preview_url) ??
        cleanText(finalObj?.preview_url) ??
        cleanText(draftObj?.preview_url);
      const nextPreviewUrl = normalizeEnginePreviewUrl(rawPreview) ?? current.previewUrl;
      const nextSummary =
        cleanText(finalObj?.summary) ??
        cleanText(draftObj?.summary) ??
        cleanText(decisionObj?.rationale) ??
        current.summary;

      const patch: Partial<WorkflowRunCard> = {
        status: nextStatus,
        compositeScore: nextScore,
        ...(nextPreviewUrl ? { previewUrl: nextPreviewUrl } : {}),
        ...(nextSummary ? { summary: nextSummary } : {}),
        awaitingApproval: nextAwaiting,
      };

      if (onUpdateWorkflowRun) {
        const activityNote =
          decision === "approve"
            ? nextAwaiting
              ? `approved plan for "${current.title}" and generated draft.`
              : `approved & published "${current.title}" via Copilot.`
            : `requested revision on "${current.title}"${saveAsRule ? " (saved as brand rule)" : ""}.`;
        await onUpdateWorkflowRun(current.runId, patch, { syncArtifact: true, activityNote });
      } else {
        setLocalPatch(patch);
      }

      if (decision === "approve") {
        setReviseOpen(false);
        setFeedbackNote(nextAwaiting ? "Plan approved — draft ready for final review." : "Approved & Published ✓");
      } else {
        setReviseOpen(false);
        setFeedback("");
        const ruleSuffix = saveAsRule ? " · Saved as brand rule" : "";
        setSaveAsRule(false);
        setFeedbackNote(
          `Revision complete${nextScore !== null ? ` · Score ${nextScore}/100` : ""}${ruleSuffix}`,
        );
      }

      if (onRefreshArtifacts) {
        await onRefreshArtifacts().catch(() => {});
      }
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not reach Agentic Engine (:8000). Check that it is running.",
      );
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <article className="cp-run-card" data-tone={statusTone} aria-label={`Workflow run: ${current.title}`}>
      <div className="cp-run-head">
        <div className="cp-run-badges">
          <span className="cp-run-pipeline">
            <Sparkles size={10} strokeWidth={2.2} aria-hidden="true" />
            <span>{pipelineLabel}</span>
          </span>
          <span className="cp-run-status" data-tone={statusTone}>
            {statusLabel}
          </span>
        </div>
        {current.compositeScore !== null && (
          <span
            className="cp-run-score"
            data-tone={criticScoreTone(current.compositeScore)}
            title="Brand Critic composite score"
          >
            {current.compositeScore}/100
          </span>
        )}
      </div>

      <div className="cp-run-body">
        <div className="cp-run-title">{current.title}</div>
        {current.summary && <p className="cp-run-summary">{current.summary}</p>}
      </div>

      <div className="cp-run-links">
        {previewHref && (
          <a
            href={previewHref}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-sm cp-run-link"
          >
            <span>Open Preview</span>
            <ExternalLink size={11} strokeWidth={2.2} aria-hidden="true" />
          </a>
        )}
        {onNavigate && (
          <button
            type="button"
            className={previewHref ? "btn btn-ghost btn-sm cp-run-link" : "btn btn-secondary btn-sm cp-run-link"}
            onClick={() => onNavigate("Artifacts")}
          >
            <FolderOpen size={11} strokeWidth={2.1} aria-hidden="true" />
            <span>View in Artifacts</span>
          </button>
        )}
      </div>

      {current.awaitingApproval && (
        <div className="cp-run-hitl">
          <div className="cp-run-hitl-actions">
            <button
              type="button"
              className="btn btn-sm cp-run-approve-btn"
              disabled={submitting !== null}
              onClick={() => void submitDecision("approve")}
            >
              <CheckCircle2 size={12} strokeWidth={2.2} aria-hidden="true" />
              <span>{submitting === "approve" ? "Approving…" : "Approve & Publish"}</span>
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm cp-run-revise-toggle"
              aria-expanded={reviseOpen}
              disabled={submitting !== null}
              onClick={() => {
                setReviseOpen((v) => !v);
                setActionError(null);
              }}
            >
              <RotateCcw size={11} strokeWidth={2.2} aria-hidden="true" />
              <span>Request Revision</span>
            </button>
          </div>

          {reviseOpen && (
            <div className="cp-run-revise-box">
              <textarea
                className="input cp-run-revise-input"
                rows={2}
                value={feedback}
                disabled={submitting !== null}
                onChange={(ev) => setFeedback(ev.target.value)}
                placeholder="Describe what to refine (e.g. tighter bullets, higher contrast, stronger headline)…"
                aria-label="Revision feedback"
              />
              <label className="cp-run-rule-check">
                <input
                  type="checkbox"
                  checked={saveAsRule}
                  disabled={submitting !== null}
                  onChange={(ev) => setSaveAsRule(ev.target.checked)}
                />
                <span>Save as brand rule</span>
              </label>
              <div className="cp-run-revise-foot">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={submitting !== null}
                  onClick={() => {
                    setReviseOpen(false);
                    setActionError(null);
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={submitting !== null || !feedback.trim()}
                  onClick={() => void submitDecision("revise")}
                >
                  <Send size={11} strokeWidth={2.2} aria-hidden="true" />
                  <span>{submitting === "revise" ? "Revising…" : "Send Revision"}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {feedbackNote && <div className="cp-run-note">{feedbackNote}</div>}
      {actionError && (
        <div className="cp-run-error" role="alert">
          <AlertCircle size={12} strokeWidth={2.2} aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      )}
    </article>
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
  onNavigate?: (page: Page) => void;
  onRefreshArtifacts?: () => Promise<unknown>;
  onUpdateWorkflowRun?: (
    runId: string,
    patch: Partial<WorkflowRunCard>,
    opts?: { syncArtifact?: boolean; activityNote?: string },
  ) => void | Promise<void>;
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
  onNavigate,
  onRefreshArtifacts,
  onUpdateWorkflowRun,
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
  const viewBrand = useMemo(() => applyPending(brand, pending), [brand, pending]);
  const liveReadiness = useMemo(() => computeLiveReadiness(viewBrand), [viewBrand]);
  const interviewQueue = useMemo(() => buildGuidedInterviewQueue(viewBrand), [viewBrand]);
  const canSend = !busy && (draft.trim().length > 0 || attachments.length > 0);

  const [interviewActive, setInterviewActive] = useState(false);
  const [sessionPillarIds, setSessionPillarIds] = useState<string[]>([]);
  const [activeStepIdx, setActiveStepIdx] = useState(0);

  const liveRefs = useRef({ viewBrand, busy, onAsk });
  liveRefs.current = { viewBrand, busy, onAsk };

  const startInterview = useCallback((preferredPillarId?: string, sendKickoff = true) => {
    const curBrand = liveRefs.current.viewBrand;
    const queue = buildGuidedInterviewQueue(curBrand);
    let orderedIds = queue.map((item) => item.pillar_id);

    if (preferredPillarId) {
      const idx = orderedIds.indexOf(preferredPillarId);
      if (idx > 0) {
        orderedIds = [preferredPillarId, ...orderedIds.filter((id) => id !== preferredPillarId)];
      } else if (idx === -1) {
        const specific = getGuidedInterviewItemForPillar(curBrand, preferredPillarId);
        if (specific) orderedIds = [preferredPillarId, ...orderedIds];
      }
    }

    if (orderedIds.length === 0) return;

    setSessionPillarIds(orderedIds);
    setActiveStepIdx(0);
    setInterviewActive(true);

    if (sendKickoff && !liveRefs.current.busy) {
      const firstItem = getGuidedInterviewItemForPillar(curBrand, orderedIds[0]);
      if (firstItem) liveRefs.current.onAsk(firstItem.kickoffPrompt);
    }
  }, []);

  useEffect(() => {
    const pendingStart = consumePendingGuidedInterview(brand.brand_id);
    if (pendingStart) {
      startInterview(pendingStart.pillarId, false);
    }
  }, [brand.brand_id, startInterview]);

  useEffect(() => {
    const onStartInterview = (ev: Event) => {
      const customEv = ev as CustomEvent<{ pillarId?: string }>;
      customEv.preventDefault();
      startInterview(customEv.detail?.pillarId, true);
    };
    window.addEventListener(GUIDED_INTERVIEW_EVENT, onStartInterview);
    return () => window.removeEventListener(GUIDED_INTERVIEW_EVENT, onStartInterview);
  }, [startInterview]);

  const sessionSteps = useMemo(() => {
    if (!interviewActive) return [];
    const ids = sessionPillarIds.length > 0 ? sessionPillarIds : interviewQueue.map((item) => item.pillar_id);
    return ids
      .map((id) => getGuidedInterviewItemForPillar(viewBrand, id))
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [interviewActive, sessionPillarIds, interviewQueue, viewBrand]);

  const clampedStepIdx = sessionSteps.length > 0 ? Math.min(activeStepIdx, sessionSteps.length - 1) : 0;
  const activeStep = sessionSteps[clampedStepIdx] ?? null;
  const allSessionDone =
    sessionSteps.length > 0 && sessionSteps.every((step) => step.score >= GUIDED_INTERVIEW_THRESHOLD);

  const advanceNextPillar = () => {
    if (sessionSteps.length === 0) {
      setInterviewActive(false);
      return;
    }
    if (clampedStepIdx + 1 < sessionSteps.length) {
      const nextIdx = clampedStepIdx + 1;
      setActiveStepIdx(nextIdx);
      if (!busy) onAsk(sessionSteps[nextIdx].kickoffPrompt);
      return;
    }
    const remainingIdx = sessionSteps.findIndex((step) => step.score < GUIDED_INTERVIEW_THRESHOLD);
    if (remainingIdx >= 0 && remainingIdx !== clampedStepIdx) {
      setActiveStepIdx(remainingIdx);
      if (!busy) onAsk(sessionSteps[remainingIdx].kickoffPrompt);
      return;
    }
    setInterviewActive(false);
  };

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
          <div className="side-title">Copilot</div>
          <div className="side-meta">
            {modelLabel} · {hasVoice ? (voice.mode === "gradium" ? "Gradium voice" : "Browser voice") : "Text"}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm head-btn voice-toggle"
          data-on={voiceOn}
          title={voiceOn ? "Turn voice off" : "Turn voice on"}
          onClick={onToggleVoice}
        >
          <span className="switch" data-on={voiceOn} aria-hidden="true"><span /></span>
          {voiceOn ? "Voice on" : "Voice off"}
        </button>
        {messages.length > 1 && (
          <button type="button" className="btn btn-ghost btn-sm head-btn" title="Clear chat history" disabled={busy} onClick={onClear}>
            <Icon icon={RotateCcw} size={14} />
            Clear
          </button>
        )}
        <button type="button" className="btn btn-ghost btn-icon head-icon" title="Collapse" onClick={onCollapse}>
          <Icon icon={overlay ? X : PanelRightClose} size={14} />
        </button>
      </div>

      <div className="cp-head-bar">
        {interviewQueue.length > 0 || interviewActive ? (
          <button
            type="button"
            className="plain cp-interview-btn"
            data-active={interviewActive}
            aria-pressed={interviewActive}
            title={
              interviewActive
                ? "Exit Guided Brand Deepening Interview"
                : `Start Guided Brand Deepening Interview (${interviewQueue.length} pillar gap${interviewQueue.length === 1 ? "" : "s"} below ${GUIDED_INTERVIEW_THRESHOLD}%)`
            }
            onClick={() => {
              if (interviewActive) setInterviewActive(false);
              else startInterview(undefined, true);
            }}
          >
            <Sparkles size={12} strokeWidth={2.2} aria-hidden="true" />
            <span>{interviewActive ? "Guided Interview" : "Interview"}</span>
            <span className="cp-interview-count">
              · {interviewQueue.length > 0 ? `${interviewQueue.length} gap${interviewQueue.length === 1 ? "" : "s"}` : "All ready"}
            </span>
          </button>
        ) : (
          <span
            className="cp-ready-badge"
            title={`All 6 readiness pillars are at ${GUIDED_INTERVIEW_THRESHOLD}% or above`}
          >
            <CheckCircle2 size={12} strokeWidth={2.2} aria-hidden="true" />
            100% Ready
          </span>
        )}
        <span className="cp-readiness-mini">6-Pillar · {liveReadiness.overall_score}%</span>
      </div>

      {interviewActive && activeStep && (
        <section className="cp-interview-strip" aria-label="Guided Brand Deepening Interview">
          <div className="cp-interview-top">
            <div className="cp-interview-step">
              Step {clampedStepIdx + 1} of {sessionSteps.length} · {activeStep.label}{" "}
              <span
                className="cp-interview-score"
                data-ready={activeStep.score >= GUIDED_INTERVIEW_THRESHOLD || undefined}
              >
                ({activeStep.score}%)
              </span>
            </div>
            {activeStep.score >= GUIDED_INTERVIEW_THRESHOLD && (
              <span className="tag tag-sm tag-accent-2">✓ Ready</span>
            )}
          </div>

          <div className="cp-interview-dots" role="tablist" aria-label="Interview pillar progress">
            {sessionSteps.map((step, idx) => {
              const done = step.score >= GUIDED_INTERVIEW_THRESHOLD;
              const state = done ? "done" : idx === clampedStepIdx ? "active" : "pending";
              return (
                <button
                  key={step.pillar_id}
                  type="button"
                  role="tab"
                  aria-selected={idx === clampedStepIdx}
                  className="plain cp-interview-dot"
                  data-state={state}
                  data-current={idx === clampedStepIdx || undefined}
                  title={`${step.label} (${step.score}%)${done ? " — Ready" : ""}`}
                  aria-label={`Step ${idx + 1}: ${step.label}, ${step.score} percent${done ? ", ready" : ""}`}
                  onClick={() => setActiveStepIdx(idx)}
                />
              );
            })}
          </div>

          <div className="cp-interview-hint">
            {activeStep.score >= GUIDED_INTERVIEW_THRESHOLD
              ? `Reached ${activeStep.score}% readiness — move to the next pillar or refine further.`
              : activeStep.missing_signals[0]
                ? `Gap: ${activeStep.missing_signals[0]}`
                : "Reply below or tap the mic to deepen this brand pillar."}
          </div>

          <div className="cp-quick-chips">
            {activeStep.quickAnswers.slice(0, 3).map((reply) => (
              <button
                key={reply}
                type="button"
                className="plain cp-quick-chip"
                disabled={busy}
                onClick={() => onAsk(reply)}
              >
                {reply}
              </button>
            ))}
          </div>

          <div className="cp-interview-foot">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setInterviewActive(false)}
            >
              Exit
            </button>
            {clampedStepIdx < sessionSteps.length - 1 ? (
              <button
                type="button"
                className={activeStep.score >= GUIDED_INTERVIEW_THRESHOLD ? "btn btn-accent btn-sm" : "btn btn-raised btn-sm"}
                disabled={busy}
                onClick={advanceNextPillar}
              >
                Next pillar <ArrowRight size={12} aria-hidden="true" />
              </button>
            ) : !allSessionDone ? (
              <button
                type="button"
                className="btn btn-raised btn-sm"
                disabled={busy}
                onClick={advanceNextPillar}
              >
                Next pillar <ArrowRight size={12} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-dark btn-sm"
                onClick={() => setInterviewActive(false)}
              >
                <CheckCircle2 size={12} aria-hidden="true" /> Done
              </button>
            )}
          </div>
        </section>
      )}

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
          return (
            <div className="msg" data-from={m.from} key={i}>
              {m.text.trim().length > 0 && (
                <div className={isError ? "bubble bubble-error" : "bubble"}>
                  {isError && <Icon icon={CircleAlert} size={14} />}
                  {m.from === "agent" ? <ChatMarkdown text={m.text} hideImageUrls={attachedUrls} brand={viewBrand} /> : m.text}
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
              {m.from === "agent" && m.workflowRuns && m.workflowRuns.length > 0 && (
                <div className="cp-run-cards">
                  {m.workflowRuns.map((run) => (
                    <WorkflowRunCardView
                      key={run.runId}
                      card={run}
                      onNavigate={onNavigate}
                      onRefreshArtifacts={onRefreshArtifacts}
                      onUpdateWorkflowRun={onUpdateWorkflowRun}
                    />
                  ))}
                </div>
              )}
              {m.from === "agent" && <ToolOutcomePills tools={m.tools} onlyFeatured />}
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
            <ToolOutcomePills tools={thinking.tools} />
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

      {messages.length < 3 && !interviewActive && (
        <div className="side-suggest">
          {quickPromptsForPage(page).map((q) => (
            <button type="button" className="plain suggest" key={q} disabled={busy} onClick={() => onAsk(q)}>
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
          {/* the draft's images sit inside the composer, above the message line: small thumbnails with their
              caption, a small × chip on the corner */}
          {attachments.length > 0 && (
            <div className="attach-strip" aria-label="Attached reference images">
              {attachments.map((img, idx) => (
                <div className="attach-card" key={`${img.label}-${idx}`} title={img.label}>
                  <ImagePreview src={img.url} alt={img.label} caption={img.label} compact />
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
            // voice off: a decorative ghost keeps the mic's slot, so the attach button never jumps
            <span className="mic-btn mic-btn-ghost" aria-hidden="true">
              <MicIcon off />
            </span>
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
              <MicIcon off={!voice.micOn && !voice.speaking} />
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
          <button type="submit" className="btn btn-accent" disabled={!canSend}>
            <Icon icon={ArrowUp} size={14} />
            Send
          </button>
        </div>
      </form>
    </aside>
  );
}
