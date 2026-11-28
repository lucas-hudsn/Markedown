import { fmt, isHex, type Pending } from "@/lib/brand";
import type { MasterBrand } from "@/lib/types";
import { ImagePreview, isImageRef } from "./ImagePreview";

function Backdrop({ onClose, width, children }: { onClose: () => void; width: number; children: React.ReactNode }) {
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" style={{ width: `min(${width}px, 100%)` }} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

interface ReviewProps {
  pending: Pending;
  onRevert: (path: string) => void;
  onClose: () => void;
  onPublish: () => void;
}

export function ReviewDialog({ pending, onRevert, onClose, onPublish }: ReviewProps) {
  return (
    <Backdrop onClose={onClose} width={620}>
      <div className="dialog-title">Review changes</div>
      <div className="muted" style={{ fontSize: 13, marginTop: -8 }}>
        Publishing writes to master_brand.json, syncs Qontext and marks these fields as confirmed. Future generations use the new values.
      </div>
      <div className="divided" style={{ maxHeight: "50vh", overflow: "auto" }}>
        {Object.entries(pending).map(([path, d]) => {
          const toImages = Array.isArray(d.to) ? d.to.filter(isImageRef) : isImageRef(d.to) ? [d.to] : [];
          const fromIsImg = isImageRef(d.from);
          const isDark = /logo_dark/i.test(path);
          return (
            <div className="diff-row" key={path}>
              <div>
                <b style={{ fontSize: 13 }}>{d.label}</b> <span className="mono faint" style={{ fontSize: 11 }}>{path}</span>
              </div>
              <button className="btn btn-ghost btn-sm" onClick={() => onRevert(path)}>Revert</button>
              <div className="diff">
                {fromIsImg ? (
                  <ImagePreview src={d.from} alt={`Previous ${d.label}`} compact darkBg={isDark} />
                ) : (
                  <s>{d.from}</s>
                )}
                <span className="faint">→</span>
                {toImages.length > 0 ? (
                  <div className="chips" style={{ gap: 6 }}>
                    {toImages.map((src) => (
                      <ImagePreview key={src} src={src} alt={d.label} caption={src.split("/").pop()} compact darkBg={isDark} />
                    ))}
                  </div>
                ) : (
                  <>
                    {isHex(d.to) && <span className="dot" style={{ width: 12, height: 12, background: d.to }} />}
                    <b>{fmt(d.to)}</b>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="dialog-actions">
        <button className="btn btn-secondary" onClick={onClose}>Keep editing</button>
        <button className="btn btn-dark" onClick={onPublish}>Publish to Qontext</button>
      </div>
    </Backdrop>
  );
}

export function JsonDialog({ brand, hasDrafts, onClose }: { brand: MasterBrand; hasDrafts: boolean; onClose: () => void }) {
  return (
    <Backdrop onClose={onClose} width={760}>
      <div style={{ display: "flex", alignItems: "center" }}>
        <div className="dialog-title">master_brand.json</div>
        <span className="tag tag-neutral" style={{ marginLeft: "auto" }}>{hasDrafts ? "Includes unpublished drafts" : "Published"}</span>
      </div>
      <pre className="json">{JSON.stringify(brand, null, 2)}</pre>
      <div className="dialog-actions">
        <button className="btn btn-secondary" onClick={onClose}>Close</button>
      </div>
    </Backdrop>
  );
}
