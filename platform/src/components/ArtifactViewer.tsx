"use client";

import { ChevronLeft, ChevronRight, CircleCheck, Download, FileText, Image as ImageIcon, Presentation, Sparkle, TriangleAlert, Type, X } from "lucide-react";
import { useState } from "react";
import { isHex } from "@/lib/brand";
import { artifactCategory, type Artifact } from "@/lib/demo";
import type { MasterBrand } from "@/lib/types";
import { scoreTag } from "./ArtifactsTable";
import { Icon } from "./Icon";
import { isImageRef } from "./ImagePreview";

interface Props {
  artifact: Artifact;
  brand: MasterBrand;
  onClose: () => void;
  onFixWithCopilot: (prompt: string) => void;
}

/** A key path may only break after a "." ("visuals.layout_preferences." / "border_radius"), never mid-word. */
function breakable(path: string): React.ReactNode[] {
  return path.split(/(?<=\.)/).flatMap((seg, i) => (i ? [<wbr key={`w${i}`} />, seg] : [seg]));
}

/** Critic text marks paths and tokens with backticks; show those as inline code instead of raw marks. */
function withInlineCode(text: string): React.ReactNode[] {
  return text.split(/(`[^`\n]+`)/g).map((part, i) =>
    part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
      <code key={i} className="inline-code" title={part.slice(1, -1)}>{breakable(part.slice(1, -1))}</code>
    ) : (
      part
    ),
  );
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function buildArtifactPreview(artifact: Artifact, brand: MasterBrand): { slides?: string[]; html?: string } {
  if (artifact.slides && artifact.slides.length > 0) return { slides: artifact.slides };
  if (artifact.html && artifact.html.trim()) return { html: artifact.html };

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

  if (artifact.imageUrl && isImageRef(artifact.imageUrl)) {
    return {
      html: `<!DOCTYPE html><html><head><meta charset="utf-8" />${baseTag}<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#f3f4f6;padding:24px;box-sizing:border-box}img{max-width:100%;max-height:86vh;border-radius:12px;border:1px solid rgba(0,0,0,0.06);box-shadow:0 1px 2px rgba(0,0,0,0.05);object-fit:contain}</style></head><body><img src="${esc(artifact.imageUrl)}" alt="${esc(artifact.name)}" /></body></html>`,
    };
  }

  const lightLogo = isImageRef(brand.visuals.assets.logo_light) ? brand.visuals.assets.logo_light : null;
  const darkLogo = isImageRef(brand.visuals.assets.logo_dark) ? brand.visuals.assets.logo_dark : null;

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

    const slides = [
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
    ];
    return { slides };
  }

  if (artifact.id === "email-signature") {
    return {
      html: `<!DOCTYPE html><html><head><meta charset="utf-8" />${baseTag}<style>${commonCss} body{padding:40px;background:#F3F4F6;}</style></head><body>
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
    const imgs = brand.visuals.assets.generated_assets.filter(isImageRef);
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

  // A4 Document layout (Order form template / SaaS agreement restyle)
  const isLegal = artifact.id === "saas-agreement-restyle";
  return {
    html: `<!DOCTYPE html><html><head><meta charset="utf-8" />${baseTag}<style>
      ${commonCss}
      body { background: #F3F4F6; padding: 28px; }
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
  const preview = buildArtifactPreview(artifact, brand);
  const slides = preview.slides;
  const activeHtml = slides ? slides[slideIdx] : preview.html ?? "";
  // what the stage frames (presentation only): decks and A4 sheets keep the tall stage, a signature or a single
  // image lets the dialog shrink to its content, a visual grid / stored HTML is framed so its background stays inside
  const kind = slides
    ? "deck"
    : artifact.html?.trim()
      ? "html"
      : artifact.id === "email-signature"
        ? "signature"
        : artifact.imageUrl && isImageRef(artifact.imageUrl)
          ? "image"
          : /generated|image/i.test(artifact.type)
            ? "grid"
            : "document";
  // a deck without stored slides is shown as a stand-in preview; say so, and how many slides the file has
  const standIn = Boolean(slides && !artifact.slides?.length);
  const fileSlides = Number(/(\d+)\s*slides?/i.exec(artifact.type)?.[1] ?? 0);
  const TitleGlyph = { Decks: Presentation, Documents: FileText, Visuals: ImageIcon }[artifact.category ?? artifactCategory(artifact)];

  const avoidColors = new Set(brand.onboarding.avoid.colors.map((c) => c.toLowerCase()));
  const avoidFonts = new Set(brand.onboarding.avoid.fonts.map((f) => f.toLowerCase()));

  const downloadHtml = () => {
    const blob = new Blob([activeHtml], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${artifact.id}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const fixPrompt =
    artifact.status === "Needs fixes" || artifact.criticFindings.length > 0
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
                <span className="modal-score-sep" aria-hidden="true">·</span>
                Critic <b>{artifact.score}</b><span className="modal-score-of">/100</span>
              </span>
              {standIn && <span className="tag tag-outline" title="Stand-in preview built from the brand file">Preview</span>}
            </div>
            <div className="modal-sub">
              {artifact.type} · Updated {artifact.updated}
            </div>
          </div>

          <button type="button" className="btn btn-ghost btn-sm" onClick={downloadHtml}>
            <Icon icon={Download} size={14} /> Export HTML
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
            <div className="artifact-frame-shell" data-deck={Boolean(slides)}>
              <iframe
                title={artifact.name}
                srcDoc={activeHtml}
                sandbox="allow-same-origin"
                className="artifact-iframe"
              />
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
                  {standIn && fileSlides > slides.length && <span className="pager-note"> · {fileSlides} in file</span>}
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
                {artifact.summary}
              </p>
            </div>

            {/* the same two groups and chip as the source viewer: an overline with a count, then the chips; a
                swatch dot leads a colour, the Type glyph leads a font */}
            {(artifact.usedTokens?.colors?.length ?? 0) > 0 && (
              <div className="meta-section">
                <div className="eyebrow eyebrow-count">Detected colors <span className="count">{artifact.usedTokens!.colors!.length}</span></div>
                {(artifact.usedTokens?.colors?.length ?? 0) > 0 && (
                  <div className="chips token-row">
                    {artifact.usedTokens!.colors!.map((hex) => {
                      const banned = avoidColors.has(hex.toLowerCase());
                      return (
                        <span className={`tag ${banned ? "tag-red" : "tag-neutral"}`} key={hex}>
                          {isHex(hex) && <span className="dot" style={{ background: hex }} />}
                          <span className="mono tag-mono">{hex}</span>
                          {banned ? " (avoid)" : ""}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {(artifact.usedTokens?.fonts?.length ?? 0) > 0 && (
              <div className="meta-section">
                <div className="eyebrow eyebrow-count">Detected fonts <span className="count">{artifact.usedTokens!.fonts!.length}</span></div>
                {(artifact.usedTokens?.fonts?.length ?? 0) > 0 && (
                  <div className="chips token-row">
                    {artifact.usedTokens!.fonts!.map((f) => {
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
                )}
              </div>
            )}

            <div className="meta-section">
              <div className="eyebrow eyebrow-count">
                Brand Critic
                {artifact.criticFindings.length > 0 && <span className="count" title={`${artifact.criticFindings.length} finding${artifact.criticFindings.length === 1 ? "" : "s"}`}>{artifact.criticFindings.length}</span>}
              </div>
              {/* findings and the all-clear share one row format: a status glyph and a line of text, no box */}
              <div className="finding-list">
                {artifact.criticFindings.length > 0 ? (
                  artifact.criticFindings.map((f, i) => (
                    <div key={i} className="finding-card">
                      <Icon icon={TriangleAlert} size={14} className="finding-warn" />
                      <span>{withInlineCode(f)}</span>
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
