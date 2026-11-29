"use client";

import {
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Maximize2,
  Monitor,
  Presentation,
  Smartphone,
  Sparkle,
  TriangleAlert,
  Type,
  X,
} from "lucide-react";
import { useState } from "react";
import { isHex } from "@/lib/brand";
import { artifactCategory, type Artifact } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import { scoreTag } from "./ArtifactsTable";
import { Icon } from "./Icon";
import { isImageRef } from "./ImagePreview";

/** Engine artifacts persisted into ClickHouse may include additional workflow fields. */
export type EngineArtifact = Artifact & {
  previewUrl?: string | null;
  runId?: string | null;
  pipelineType?: string | null;
};

type ViewportMode = "fit" | "a4" | "desktop" | "mobile";

interface Props {
  artifact: EngineArtifact;
  brand: MasterBrand;
  onClose: () => void;
  onFixWithCopilot: (prompt: string) => void;
}

const VIEWPORT_OPTIONS: Array<{
  id: ViewportMode;
  label: string;
  hint: string;
  Icon: typeof Maximize2;
}> = [
  { id: "fit", label: "Fit", hint: "Fit stage", Icon: Maximize2 },
  { id: "a4", label: "A4", hint: "A4 · 210×297mm", Icon: FileText },
  { id: "desktop", label: "Desktop", hint: "Desktop · 1280px", Icon: Monitor },
  { id: "mobile", label: "Mobile", hint: "Mobile · 390px", Icon: Smartphone },
];

const ENGINE_STATIC_HOSTNAMES = new Set([
  "localhost",
  "127.0.0.1",
  "presentation",
  "host.docker.internal",
]);

/**
 * Normalizes Agentic Engine (:8000) static paths (`/outputs/...`, `/base-templates/...`,
 * or localhost/Docker engine URLs) to Platform's SSRF-safe `/api/engine/...` proxy path.
 */
export function normalizeEngineUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/api/engine/outputs/") || trimmed.startsWith("/api/engine/base-templates/")) {
    return trimmed;
  }
  if (trimmed.startsWith("/outputs/") || trimmed.startsWith("/base-templates/")) {
    return `/api/engine${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === "http:" &&
      ENGINE_STATIC_HOSTNAMES.has(parsed.hostname.toLowerCase()) &&
      parsed.port === "8000" &&
      (parsed.pathname.startsWith("/outputs/") || parsed.pathname.startsWith("/base-templates/"))
    ) {
      return `/api/engine${parsed.pathname}${parsed.search}`;
    }
  } catch {
    // Keep relative or data URLs unchanged
  }
  return trimmed;
}

function rewriteEngineAssetRefs(html: string): string {
  return html.replace(
    /(["'(])(?:https?:\/\/(?:localhost|127\.0\.0\.1|presentation|host\.docker\.internal):8000)?(\/(?:outputs|base-templates)\/)/gi,
    "$1/api/engine$2",
  );
}

function isSvgText(raw: string): boolean {
  return /^\s*(?:<\?xml[\s\S]*?\?>\s*)?(?:<!DOCTYPE\s+svg[\s\S]*?>\s*)?<svg[\s>]/i.test(raw);
}

function isSvgUrl(url: string): boolean {
  return /\.svg(\?.*)?$/i.test(url) || url.startsWith("data:image/svg+xml");
}

function isDirectImageUrl(url: string): boolean {
  return (
    url.startsWith("data:image/") ||
    /\.(png|jpe?g|webp|gif|svg|ico)(\?.*)?$/i.test(url)
  );
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function wrapInlineSvgHtml(svgMarkup: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8" /><style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      width: 100%;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background-color: #fafafb;
      background-image: repeating-conic-gradient(rgba(148, 163, 184, 0.14) 0% 25%, #fafafb 0% 50%);
      background-size: 20px 20px;
    }
    svg {
      max-width: 100%;
      max-height: calc(100vh - 48px);
      height: auto;
      display: block;
    }
  </style></head><body>${svgMarkup}</body></html>`;
}

type ResolvedPreview =
  | { kind: "slides"; slides: string[]; openUrl: string | null }
  | { kind: "inline-svg"; svg: string; html: string; openUrl: string | null }
  | { kind: "inline-html"; html: string; openUrl: string | null }
  | { kind: "proxied-image"; url: string; isSvg: boolean }
  | { kind: "proxied-iframe"; url: string }
  | { kind: "synthetic-html"; html: string; openUrl: string | null };

function resolveArtifactPreview(artifact: EngineArtifact, brand: MasterBrand): ResolvedPreview {
  const proxiedPreviewUrl = normalizeEngineUrl(artifact.previewUrl);
  const proxiedImageUrl = normalizeEngineUrl(artifact.imageUrl);

  if (artifact.slides && artifact.slides.length > 0) {
    return {
      kind: "slides",
      slides: artifact.slides.map(rewriteEngineAssetRefs),
      openUrl: proxiedPreviewUrl,
    };
  }

  if (artifact.html && artifact.html.trim()) {
    const trimmed = artifact.html.trim();
    if (isSvgText(trimmed)) {
      return {
        kind: "inline-svg",
        svg: trimmed,
        html: wrapInlineSvgHtml(trimmed),
        openUrl: proxiedPreviewUrl,
      };
    }
    return {
      kind: "inline-html",
      html: rewriteEngineAssetRefs(trimmed),
      openUrl: proxiedPreviewUrl,
    };
  }

  if (proxiedPreviewUrl) {
    if (isDirectImageUrl(proxiedPreviewUrl)) {
      return {
        kind: "proxied-image",
        url: proxiedPreviewUrl,
        isSvg: isSvgUrl(proxiedPreviewUrl),
      };
    }
    return {
      kind: "proxied-iframe",
      url: proxiedPreviewUrl,
    };
  }

  if (proxiedImageUrl && (isDirectImageUrl(proxiedImageUrl) || isImageRef(proxiedImageUrl))) {
    return {
      kind: "proxied-image",
      url: proxiedImageUrl,
      isSvg: isSvgUrl(proxiedImageUrl),
    };
  }

  // Fallback synthetic brand preview for demo artifacts without persisted HTML or previewUrl.
  const c = brand.visuals.colors;
  const primary = c.primary || "#0F172A";
  const secondary = c.secondary || "#3B82F6";
  const accent = c.accent || "#F59E0B";
  const bg = c.background || "#FFFFFF";
  const surface = c.surface || "#F8FAFC";
  const text = c.text_primary || "#18181B";
  const headFont = brand.visuals.typography.heading_font || "system-ui";
  const bodyFont = brand.visuals.typography.body_font || "system-ui";
  const name = esc(brand.identity.name);
  const tagline = esc(brand.identity.tagline || brand.onboarding.summary || "Brand-consistent deliverables at scale.");
  const mission = esc(brand.identity.mission || brand.onboarding.summary || "");
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const baseTag = origin ? `<base href="${origin}/" />` : "";

  const lightLogoRaw = normalizeEngineUrl(brand.visuals.assets.logo_light);
  const darkLogoRaw = normalizeEngineUrl(brand.visuals.assets.logo_dark);
  const lightLogo = lightLogoRaw && isImageRef(lightLogoRaw) ? lightLogoRaw : null;
  const darkLogo = darkLogoRaw && isImageRef(darkLogoRaw) ? darkLogoRaw : null;

  const logoLightHtml = lightLogo
    ? `<img src="${esc(lightLogo)}" alt="${name}" style="height:34px;max-width:160px;object-fit:contain;" />`
    : `<strong style="font-size:20px;letter-spacing:-0.02em;color:${primary}">${name}</strong>`;
  const logoDarkHtml = darkLogo
    ? `<img src="${esc(darkLogo)}" alt="${name}" style="height:36px;max-width:160px;object-fit:contain;" />`
    : `<strong style="font-size:22px;letter-spacing:-0.02em;color:#FFFFFF">${name}</strong>`;

  const commonCss = `
    * { box-sizing: border-box; }
    body { margin: 0; font-family: '${esc(bodyFont)}', system-ui, -apple-system, sans-serif; color: ${text}; background: ${bg}; }
    h1, h2, h3 { font-family: '${esc(headFont)}', system-ui, -apple-system, sans-serif; margin: 0; }
  `;

  if (/deck/i.test(artifact.type)) {
    const isPitch = artifact.id === "series-b-investor-pitch";
    const slideBase = (inner: string, slideBg: string, slideFg: string, pageNum: number, total: number) => `<!DOCTYPE html>
      <html><head><meta charset="utf-8" />${baseTag}<style>
        ${commonCss}
        html, body { width: 100%; height: 100%; overflow: hidden; }
        .slide { width: 100vw; height: 100vh; padding: 56px 68px; display: flex; flex-direction: column; justify-content: space-between; background: ${slideBg}; color: ${slideFg}; }
        .foot { display: flex; justify-content: space-between; align-items: center; font-size: 13px; opacity: 0.72; }
        .pill { display: inline-block; padding: 5px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; background: ${accent}; color: #FFFFFF; }
        .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin-top: 28px; }
        .card { background: ${surface}; color: ${text}; border: 1px solid rgba(0,0,0,0.08); border-radius: 14px; padding: 24px; }
        .big { font-size: 46px; font-weight: 800; color: ${primary}; letter-spacing: -0.03em; }
        ul { padding-left: 22px; display: flex; flex-direction: column; gap: 14px; font-size: 20px; line-height: 1.45; }
      </style></head><body>
        <div class="slide">
          ${inner}
          <div class="foot"><span>${name} · ${esc(artifact.name)}</span><span>${pageNum} / ${total}</span></div>
        </div>
      </body></html>`;

    return {
      kind: "slides",
      openUrl: null,
      slides: [
        slideBase(
          `<div style="display:flex;justify-content:space-between;align-items:center">${logoDarkHtml}<span class="pill">${isPitch ? "Series B" : "Sales Deck"}</span></div>
           <div style="max-width:720px">
             <h1 style="font-size:52px;line-height:1.06;margin-bottom:18px">${esc(artifact.name)}</h1>
             <p style="font-size:21px;line-height:1.45;opacity:0.9;margin:0">${tagline}</p>
           </div>`,
          primary,
          "#FFFFFF",
          1,
          4,
        ),
        slideBase(
          `<div>
             <div style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${accent};margin-bottom:12px">Impact & Traction</div>
             <h2 style="font-size:38px;line-height:1.15">Measurable outcomes from day one</h2>
             <div class="grid">
               <div class="card"><div class="big">98%</div><div style="margin-top:8px;font-size:15px">Inbound call resolution without wait queues</div></div>
               <div class="card"><div class="big">3.4×</div><div style="margin-top:8px;font-size:15px">Faster response across customer touchpoints</div></div>
               <div class="card"><div class="big">24/7</div><div style="margin-top:8px;font-size:15px">Always-on brand-consistent voice experience</div></div>
             </div>
           </div>`,
          bg,
          text,
          2,
          4,
        ),
        slideBase(
          `<div>
             <div style="font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${secondary};margin-bottom:12px">Why ${name}</div>
             <h2 style="font-size:38px;line-height:1.15;margin-bottom:24px">${mission || "Built for enterprise teams"}</h2>
             <ul>
               <li>Automates routine customer interactions while escalating edge cases seamlessly.</li>
               <li>Integrates directly into existing CRM and telephony stacks in days.</li>
               <li>Enforces consistent tone, compliance, and brand guardrails on every call.</li>
               <li>Real-time analytics and audit trail for operations leaders.</li>
             </ul>
           </div>`,
          bg,
          text,
          3,
          4,
        ),
        slideBase(
          `<div style="display:flex;justify-content:space-between;align-items:center">${logoDarkHtml}</div>
           <div style="max-width:680px">
             <h2 style="font-size:46px;line-height:1.1;margin-bottom:16px">Let’s launch your pilot</h2>
             <p style="font-size:20px;opacity:0.88;margin:0">${esc(brand.source_url || `${brand.brand_id}.com`)}</p>
           </div>`,
          primary,
          "#FFFFFF",
          4,
          4,
        ),
      ],
    };
  }

  if (artifact.id === "email-signature") {
    return {
      kind: "synthetic-html",
      openUrl: null,
      html: `<!DOCTYPE html><html><head><meta charset="utf-8" />${baseTag}<style>${commonCss} body{padding:40px;background:#F5F5F4;}</style></head><body>
        <div style="max-width:580px;margin:0 auto;background:#FFFFFF;border-radius:12px;border:1px solid #E5E5E5;padding:28px;">
          <div style="font-size:13px;color:#737373;margin-bottom:18px">Best regards,</div>
          <table cellpadding="0" cellspacing="0" style="border-top:2px solid ${primary};padding-top:16px;width:100%">
            <tr>
              <td style="vertical-align:top;padding-right:20px">${logoLightHtml}</td>
              <td style="vertical-align:top;border-left:1px solid #E5E5E5;padding-left:20px">
                <div style="font-weight:700;font-size:15px;color:${text}">Alex Morgan</div>
                <div style="font-size:13px;color:${secondary};margin-top:2px">Head of Enterprise Partnerships · ${name}</div>
                <div style="font-size:12px;color:#666;margin-top:8px">${tagline}</div>
                <div style="font-size:12px;margin-top:8px"><a href="${esc(brand.source_url || "#")}" style="color:${primary};text-decoration:none;font-weight:600">${esc((brand.source_url || "").replace(/^https?:\/\//, "") || `${brand.brand_id}.com`)}</a></div>
              </td>
            </tr>
          </table>
        </div>
      </body></html>`,
    };
  }

  if (/generated|image/i.test(artifact.type)) {
    const imgs = brand.visuals.assets.generated_assets
      .map((src) => normalizeEngineUrl(src))
      .filter((src): src is string => Boolean(src) && isImageRef(src));
    const cards = imgs.length
      ? imgs
          .map(
            (src, i) =>
              `<div class="v"><img src="${esc(src)}" alt="Visual ${i + 1}" /><span>Asset #${i + 1}</span></div>`,
          )
          .join("")
      : [primary, secondary, accent, text]
          .map(
            (col, i) =>
              `<div class="v" style="background:linear-gradient(135deg, ${col}, ${primary});color:#fff"><div style="padding:24px"><div style="font-size:11px;opacity:.8;text-transform:uppercase;letter-spacing:.08em">${name} · Visual ${i + 1}</div><div style="font-size:20px;font-weight:700;margin-top:8px">${tagline}</div></div></div>`,
          )
          .join("");
    return {
      kind: "synthetic-html",
      openUrl: null,
      html: `<!DOCTYPE html><html><head><meta charset="utf-8" />${baseTag}<style>
        ${commonCss}
        body { padding: 28px; background: ${bg}; }
        .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
        .v { aspect-ratio: 4/3; border-radius: 14px; overflow: hidden; border: 1px solid rgba(0,0,0,0.08); background: ${surface}; display: flex; flex-direction: column; justify-content: flex-end; position: relative; }
        .v img { width: 100%; height: 100%; object-fit: cover; position: absolute; inset: 0; }
        .v span { position: relative; z-index: 1; background: rgba(0,0,0,.55); color: #fff; font-size: 11px; padding: 4px 10px; align-self: flex-start; margin: 10px; border-radius: 999px; }
      </style></head><body><div class="grid">${cards}</div></body></html>`,
    };
  }

  const isLegal = artifact.id === "saas-agreement-restyle";
  return {
    kind: "synthetic-html",
    openUrl: null,
    html: `<!DOCTYPE html><html><head><meta charset="utf-8" />${baseTag}<style>
      ${commonCss}
      body { background: #EFECE6; padding: 28px; }
      .sheet { max-width: 720px; margin: 0 auto; background: ${surface}; padding: 44px 48px; border-radius: 8px; box-shadow: 0 6px 24px rgba(0,0,0,0.08); }
      .head { display: flex; justify-content: space-between; align-items: center; padding-bottom: 20px; border-bottom: 2px solid ${primary}; margin-bottom: 28px; }
      .meta { font-size: 12px; color: #666; text-align: right; }
      h1 { font-size: 28px; color: ${text}; margin-bottom: 10px; }
      p { font-size: 14px; line-height: 1.65; color: ${text}; }
      table { width: 100%; border-collapse: collapse; margin: 22px 0; font-size: 13px; }
      th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid rgba(0,0,0,0.1); }
      th { background: ${bg}; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: ${primary}; }
      .note { background: ${bg}; border-left: 3px solid ${accent}; padding: 12px 16px; font-size: 13px; margin-top: 24px; border-radius: 0 8px 8px 0; }
    </style></head><body>
      <div class="sheet">
        <div class="head">
          <div>${logoLightHtml}</div>
          <div class="meta"><b>${esc(artifact.name)}</b><br />Brand v${brand.onboarding.rule_set_version} · A4 Print</div>
        </div>
        <h1>${esc(artifact.name)}</h1>
        <p>${esc(artifact.summary)}</p>
        ${
          isLegal
            ? `<h3>1. Scope of Services</h3>
               <p>${name} grants Customer a non-exclusive right to access and use the platform in accordance with the agreed service levels and data processing terms.</p>
               <h3>2. Data Protection & Brand Governance</h3>
               <p>All customer interaction logs and brand configurations remain the exclusive property of Customer and are processed under EU GDPR safeguards.</p>`
            : `<table>
                 <thead><tr><th>Plan Item</th><th>Included Volume</th><th>Monthly Fee</th></tr></thead>
                 <tbody>
                   <tr><td><b>Core AI Voice Platform</b></td><td>Up to 25,000 calls / mo</td><td>€3,500</td></tr>
                   <tr><td><b>CRM & Telephony Connector</b></td><td>Bi-directional sync</td><td>€750</td></tr>
                   <tr><td><b>Dedicated Onboarding & QA</b></td><td>Brand voice calibration</td><td>Included</td></tr>
                 </tbody>
               </table>`
        }
        <div class="note"><b>Brand system applied:</b> Primary <code>${primary}</code> · Text <code>${text}</code> · Font <code>${esc(bodyFont)}</code></div>
      </div>
    </body></html>`,
  };
}

export function ArtifactViewer({ artifact, brand, onClose, onFixWithCopilot }: Props) {
  const [slideIdx, setSlideIdx] = useState(0);
  const [viewport, setViewport] = useState<ViewportMode>("fit");

  const preview = resolveArtifactPreview(artifact, brand);
  const slides = preview.kind === "slides" ? preview.slides : null;
  const activeHtml =
    preview.kind === "slides"
      ? preview.slides[slideIdx] ?? ""
      : preview.kind === "inline-svg" || preview.kind === "inline-html" || preview.kind === "synthetic-html"
        ? preview.html
        : "";
  const kind = slides
    ? "deck"
    : preview.kind === "inline-html" || preview.kind === "inline-svg" || preview.kind === "proxied-iframe"
      ? "html"
      : artifact.id === "email-signature"
        ? "signature"
        : preview.kind === "proxied-image"
          ? "image"
          : /generated|image/i.test(artifact.type)
            ? "grid"
            : "document";
  const TitleGlyph = { Decks: Presentation, Documents: FileText, Visuals: ImageIcon }[artifact.category ?? artifactCategory(artifact)];

  const isSvg = preview.kind === "inline-svg" || (preview.kind === "proxied-image" && preview.isSvg);
  const openUrl =
    preview.kind === "proxied-iframe" || preview.kind === "proxied-image"
      ? preview.url
      : preview.openUrl;

  const findings = Array.isArray(artifact.criticFindings) ? artifact.criticFindings : [];
  const avoidColors = new Set(brand.onboarding.avoid.colors.map((c) => c.toLowerCase()));
  const avoidFonts = new Set(brand.onboarding.avoid.fonts.map((f) => f.toLowerCase()));

  const triggerBlobDownload = (content: string, mime: string, filename: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownload = async () => {
    if (preview.kind === "inline-svg") {
      triggerBlobDownload(preview.svg, "image/svg+xml;charset=utf-8", `${artifact.id}.svg`);
      return;
    }
    if (preview.kind === "proxied-image") {
      try {
        const res = await fetch(preview.url);
        if (res.ok) {
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          const ext = preview.isSvg
            ? "svg"
            : (preview.url.match(/\.(png|jpe?g|webp|gif|ico)(\?.*)?$/i)?.[1]?.toLowerCase() ?? "png");
          a.href = url;
          a.download = `${artifact.id}.${ext}`;
          a.click();
          URL.revokeObjectURL(url);
          return;
        }
      } catch {
        // Fallback to opening direct asset link
      }
      window.open(preview.url, "_blank", "noopener,noreferrer");
      return;
    }
    if (preview.kind === "proxied-iframe") {
      try {
        const res = await fetch(preview.url);
        if (res.ok) {
          const text = await res.text();
          const mime = isSvgText(text) ? "image/svg+xml;charset=utf-8" : "text/html;charset=utf-8";
          const ext = isSvgText(text) ? "svg" : "html";
          triggerBlobDownload(text, mime, `${artifact.id}.${ext}`);
          return;
        }
      } catch {
        // Fallback to direct tab download
      }
      window.open(preview.url, "_blank", "noopener,noreferrer");
      return;
    }
    triggerBlobDownload(activeHtml, "text/html;charset=utf-8", `${artifact.id}.html`);
  };

  const downloadLabel = isSvg
    ? "Download SVG"
    : preview.kind === "proxied-image"
      ? "Download Image"
      : "Download HTML";

  const activeViewportHint = VIEWPORT_OPTIONS.find((v) => v.id === viewport)?.hint ?? "Fit stage";

  const fixPrompt =
    artifact.status === "Needs fixes" || findings.length > 0
      ? `Review the critic findings for “${artifact.name}” and give me exact fixes aligned with our brand file.`
      : `Review “${artifact.name}” against our latest brand rules and suggest improvements.`;

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog artifact-modal" role="dialog" aria-modal="true" data-kind={kind} onClick={(e) => e.stopPropagation()}>
        <div className="artifact-modal-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="modal-title-row">
              <span className="modal-title-icon" aria-hidden="true"><Icon icon={TitleGlyph} size={14} /></span>
              <b className="modal-title">{artifact.name}</b>
              <span className={artifact.status === "Approved" ? "tag tag-accent-2" : artifact.status === "Needs fixes" ? "tag tag-red" : "tag tag-neutral"}>
                {artifact.status}
              </span>
              {/* colour stays on the status pill; the critic score is plain tabular text */}
              <span className="modal-score" data-band={scoreTag(artifact.score)}>
                Critic <b>{artifact.score}</b><span className="modal-score-of">/100</span>
              </span>
            </div>
            <div className="modal-sub">
              {artifact.type} · Updated {artifact.updated || "Just now"}
            </div>
          </div>

          {openUrl && (
            <a
              href={openUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-ghost btn-sm"
            >
              <Icon icon={ExternalLink} size={14} /> Open ↗
            </a>
          )}

          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void handleDownload()}>
            <Icon icon={Download} size={14} /> {downloadLabel}
          </button>

          <button
            type="button"
            className={artifact.status === "Needs fixes" ? "btn btn-accent btn-sm" : "btn btn-raised btn-sm"}
            onClick={() => {
              onClose();
              onFixWithCopilot(fixPrompt);
            }}
          >
            <Icon icon={Sparkle} size={14} /> {artifact.status === "Needs fixes" ? "Fix with Copilot" : "Edit with Copilot"}
          </button>

          <button type="button" className="btn btn-secondary btn-icon" aria-label="Close" onClick={onClose}>
            <Icon icon={X} size={16} />
          </button>
        </div>

        <div className="artifact-modal-body">
          <div className="artifact-stage-col">
            <div className="artifact-toolbar">
              <div className="artifact-viewport-seg" role="radiogroup" aria-label="Viewport mode">
                {VIEWPORT_OPTIONS.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={viewport === id}
                    className="plain artifact-viewport-btn"
                    onClick={() => setViewport(id)}
                  >
                    <Icon size={12} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
              <div className="artifact-toolbar-right">
                <span className="artifact-viewport-meta">
                  {isSvg ? `SVG · ${activeViewportHint}` : activeViewportHint}
                </span>
              </div>
            </div>

            <div
              className="artifact-frame-shell"
              data-deck={Boolean(slides) && viewport === "fit"}
              data-viewport={viewport}
              data-svg={isSvg}
              data-image={preview.kind === "proxied-image"}
            >
              {preview.kind === "proxied-image" ? (
                <div className="artifact-image-stage">
                  <img src={preview.url} alt={artifact.name} />
                </div>
              ) : preview.kind === "proxied-iframe" ? (
                <iframe
                  title={artifact.name}
                  src={preview.url}
                  className="artifact-iframe"
                />
              ) : (
                <iframe
                  title={artifact.name}
                  srcDoc={activeHtml}
                  sandbox="allow-same-origin"
                  className="artifact-iframe"
                />
              )}
            </div>

            {slides && slides.length > 1 && (
              <div className="artifact-pager">
                <button
                  type="button"
                  className="btn btn-raised btn-sm"
                  disabled={slideIdx === 0}
                  onClick={() => setSlideIdx((i) => Math.max(0, i - 1))}
                >
                  <Icon icon={ChevronLeft} size={14} /> Prev
                </button>
                <span className="pager-label">
                  Slide {slideIdx + 1} of {slides.length}
                </span>
                <button
                  type="button"
                  className="btn btn-raised btn-sm"
                  disabled={slideIdx === slides.length - 1}
                  onClick={() => setSlideIdx((i) => Math.min(slides.length - 1, i + 1))}
                >
                  Next <Icon icon={ChevronRight} size={14} />
                </button>
              </div>
            )}
          </div>

          <aside className="artifact-meta-col">
            <div>
              <div className="eyebrow">Summary</div>
              <p className="meta-text">
                {artifact.summary || "Rendered brand artifact persisted from the Agentic Engine."}
              </p>
            </div>

            {(artifact.pipelineType || artifact.runId || openUrl) && (
              <div className="artifact-provenance-box">
                <div className="eyebrow">Engine provenance</div>
                {artifact.pipelineType && (
                  <div className="artifact-provenance-row">
                    <span className="muted">Pipeline</span>
                    <span className="tag tag-neutral tag-sm">{artifact.pipelineType.replace(/_/g, " ")}</span>
                  </div>
                )}
                {artifact.runId && (
                  <div className="artifact-provenance-row">
                    <span className="muted">Run ID</span>
                    <span className="mono ellipsis" style={{ fontSize: 11, maxWidth: 168 }}>{artifact.runId}</span>
                  </div>
                )}
                {openUrl && (
                  <div className="artifact-provenance-row">
                    <span className="muted">Asset</span>
                    <a
                      href={openUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mono ellipsis"
                      style={{ fontSize: 11, maxWidth: 168 }}
                    >
                      Open ↗
                    </a>
                  </div>
                )}
              </div>
            )}

            {artifact.usedTokens && (
              <div className="meta-section">
                <div className="eyebrow">Detected tokens</div>
                <div className="chips token-row">
                  {artifact.usedTokens.colors?.map((hex) => {
                    const banned = avoidColors.has(hex.toLowerCase());
                    return (
                      <span className={`tag ${banned ? "tag-red" : "tag-neutral"}`} key={hex}>
                        {isHex(hex) && <span className="dot" style={{ background: hex }} />}
                        <span className="mono tag-mono">{hex}</span>
                        {banned ? " (avoid)" : ""}
                      </span>
                    );
                  })}
                  {artifact.usedTokens.fonts?.map((f) => {
                    const banned = avoidFonts.has(f.toLowerCase());
                    return (
                      <span className={`tag ${banned ? "tag-red" : "tag-neutral"}`} key={f}>
                        <Icon icon={Type} size={12} className="token-glyph" />
                        {f}
                        {banned ? " (avoid)" : ""}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="meta-section">
              <div className="eyebrow">
                Brand Critic ({findings.length} finding{findings.length === 1 ? "" : "s"})
              </div>
              <div className="finding-list">
                {findings.length > 0 ? (
                  findings.map((f, i) => (
                    <div key={i} className="finding-card">
                      <Icon icon={TriangleAlert} size={14} className="finding-warn" />
                      <span>{f}</span>
                    </div>
                  ))
                ) : (
                  <div className="finding-card">
                    <Icon icon={CircleCheck} size={14} className="finding-ok" />
                    <span>Passes all brand rules.</span>
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
