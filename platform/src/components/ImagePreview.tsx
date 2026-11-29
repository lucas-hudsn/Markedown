"use client";

import { ArrowUpRight, Download, Maximize2, X } from "lucide-react";
import { useState } from "react";
import { Icon } from "./Icon";

export const isImageRef = (v: unknown): v is string =>
  typeof v === "string" &&
  (/^(data:image\/|\/generated\/)/.test(v.trim()) ||
    (/^(https?:\/\/|\/)/.test(v.trim()) && /\.(png|jpe?g|webp|gif|svg|ico)(\?.*)?$/i.test(v.trim())));

interface ImagePreviewProps {
  src: string;
  alt?: string;
  caption?: string;
  badge?: string;
  compact?: boolean;
  darkBg?: boolean;
  className?: string;
}

/**
 * Reusable image preview card with click-to-expand lightbox modal.
 * Used across Copilot chat, ReviewDialog, FieldEditor, AssetsPage, and Overview.
 */
export function ImagePreview({ src, alt, caption, badge, compact, darkBg, className }: ImagePreviewProps) {
  const [open, setOpen] = useState(false);
  const label = alt || caption || src.split("/").pop() || "Image preview";

  return (
    <>
      <button
        type="button"
        className={`plain img-preview ${compact ? "img-preview-sm" : ""} ${darkBg ? "img-preview-dark" : ""} ${className ?? ""}`}
        onClick={() => setOpen(true)}
        title={`Click to enlarge ${label}`}
      >
        <div className="img-preview-stage">
          <img src={src} alt={label} />
          <span className="img-preview-zoom" aria-hidden="true"><Icon icon={Maximize2} size={12} /></span>
        </div>
        {(caption || badge) && (
          <div className="img-preview-cap">
            <span className="ellipsis">{caption}</span>
            {badge && <span className="tag tag-neutral tag-sm">{badge}</span>}
          </div>
        )}
      </button>

      {open && (
        <div className="dialog-backdrop" onClick={() => setOpen(false)}>
          <div className="dialog img-lightbox" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="dialog-head">
              <div className="dialog-head-text">
                <div className="dialog-title ellipsis">{label}</div>
                {src.startsWith("data:") ? (
                  <div className="mono dialog-sub ellipsis">Attached reference image</div>
                ) : (
                  <a className="mono dialog-sub dialog-sub-link ellipsis" href={src} target="_blank" rel="noreferrer" title={src}>
                    {src}
                  </a>
                )}
              </div>
              {badge && <span className="tag tag-neutral">{badge}</span>}
              <button type="button" className="btn btn-secondary btn-icon" aria-label="Close preview" onClick={() => setOpen(false)}>
                <Icon icon={X} size={16} />
              </button>
            </div>
            <div className={`img-lightbox-stage ${darkBg ? "img-preview-dark" : ""}`}>
              <img src={src} alt={label} />
            </div>
            {/* footer (spec 4.13): ghost "open" on the left, the raised download on the right */}
            <div className="dialog-actions">
              {!src.startsWith("data:") && (
                <a className="btn btn-ghost btn-sm" href={src} target="_blank" rel="noreferrer">
                  Open original <Icon icon={ArrowUpRight} size={14} />
                </a>
              )}
              <span className="spacer" />
              <a className="btn btn-raised btn-sm" href={src} download={label}>
                <Icon icon={Download} size={14} /> Download
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
