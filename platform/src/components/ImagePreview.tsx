"use client";

import { useState } from "react";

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
          {badge && <span className="tag tag-neutral img-preview-badge">{badge}</span>}
        </div>
        {caption && (
          <div className="img-preview-cap">
            <span className="ellipsis">{caption}</span>
          </div>
        )}
      </button>

      {open && (
        <div className="dialog-backdrop" onClick={() => setOpen(false)}>
          <div className="dialog img-lightbox" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }} className="ellipsis">{label}</div>
                <div className="mono faint ellipsis" style={{ fontSize: 11 }}>
                  {src.startsWith("data:") ? "Attached reference image" : src}
                </div>
              </div>
              {badge && <span className="tag tag-neutral">{badge}</span>}
              <button type="button" className="btn btn-secondary btn-icon" aria-label="Close preview" onClick={() => setOpen(false)}>×</button>
            </div>
            <div className={`img-lightbox-stage ${darkBg ? "img-preview-dark" : ""}`}>
              <img src={src} alt={label} />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
