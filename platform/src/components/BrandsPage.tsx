import { fileHealth } from "@/lib/brand";
import type { MasterBrand } from "@/lib/types";
import { isImageRef } from "./ImagePreview";

const host = (url: string | null) => (url ? url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") : null);

interface Props {
  brands: MasterBrand[];
  activeId: string | null;
  loadErrors: string[];
  onSelect: (brandId: string) => void;
}

/** Switcher between the brands that have a master_brand.json. Brands are added in onboarding, not here. */
export function BrandsPage({ brands, activeId, loadErrors, onSelect }: Props) {
  return (
    <div className="page page-overview" data-screen-label="Brands" style={{ maxWidth: 1180 }}>
      <section className="page-head">
        <div>
          <div className="sync-line">{brands.length} brand file{brands.length === 1 ? "" : "s"}</div>
          <h1>Brands</h1>
        </div>
      </section>

      {brands.length > 0 ? (
        <div className="brand-grid">
          {brands.map((b) => {
            const h = fileHealth(b, {});
            const ob = b.onboarding;
            return (
              <button className="plain brand-card" key={b.brand_id} data-active={b.brand_id === activeId} onClick={() => onSelect(b.brand_id)}>
                <div className="palette-strip" style={{ height: 40, borderRadius: 8 }}>
                  {ob.palette.slice(0, 12).map((p) => <div key={p.token} style={{ background: p.value }} />)}
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <div className="brand-avatar" style={{ width: 32, height: 32, background: b.visuals.colors.primary ?? "var(--color-neutral-700)", color: b.visuals.colors.background ?? "#fff", overflow: "hidden" }}>
                    {(isImageRef(b.visuals.assets.favicon) || isImageRef(b.visuals.assets.logo_light) || isImageRef(b.visuals.assets.logo_dark)) ? (
                      <img
                        src={(b.visuals.assets.favicon || b.visuals.assets.logo_light || b.visuals.assets.logo_dark)!}
                        alt={b.identity.name}
                        style={{ width: "100%", height: "100%", objectFit: "cover" }}
                      />
                    ) : (
                      b.identity.name.charAt(0)
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b style={{ fontSize: 15 }}>{b.identity.name}</b>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {[host(b.source_url), `v${ob.rule_set_version}`, `${ob.sources.length} sources`].filter(Boolean).join(" · ")}
                    </div>
                  </div>
                  <span className="tag tag-neutral">{h.pct}% complete</span>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <section className="panel" style={{ maxWidth: 640 }}>
          <div className="panel-title">No brand files yet</div>
          <p className="muted" style={{ fontSize: 14 }}>
            Brands appear here once onboarding has written a master_brand.json. Reload this page after onboarding finishes.
          </p>
        </section>
      )}

      {loadErrors.length > 0 && (
        <section className="warn" style={{ fontWeight: 400 }}>
          <b>Some brand files could not be read:</b>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            {loadErrors.map((e) => <li key={e} className="mono" style={{ fontSize: 12 }}>{e}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
