import type { MasterBrand } from "@/lib/types";

function Backdrop({ onClose, width, children }: { onClose: () => void; width: number; children: React.ReactNode }) {
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" style={{ width: `min(${width}px, 100%)` }} onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

export function JsonDialog({ brand, onClose }: { brand: MasterBrand; onClose: () => void }) {
  return (
    <Backdrop onClose={onClose} width={760}>
      <div style={{ display: "flex", alignItems: "center" }}>
        <div className="dialog-title">master_brand.json</div>
        <span className="tag tag-accent-2" style={{ marginLeft: "auto" }}>Saved · v{brand.onboarding.rule_set_version}</span>
      </div>
      <pre className="json">{JSON.stringify(brand, null, 2)}</pre>
      <div className="dialog-actions">
        <button className="btn btn-secondary" onClick={onClose}>Close</button>
      </div>
    </Backdrop>
  );
}
