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
    <div className="page page-overview" data-screen-label="Brands">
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
                {/* completeness rides on the strip's corner (as status pills do on colour swatches), so the meta line
                    below has room for version, sources and the domain */}
                <div className="brand-card-strip">
                  <div className="palette-strip">
                    {ob.palette.slice(0, 12).map((p) => <div key={p.token} style={{ background: p.value }} />)}
                  </div>
                  <span className="tag tag-neutral tag-sm brand-card-score">{h.pct}% complete</span>
                </div>
                <div className="brand-card-row">
                  <div className="brand-avatar" style={{ width: 32, height: 32, ["--avatar-fill" as string]: b.visuals.colors.primary ?? "var(--color-neutral-700)", color: b.visuals.colors.background ?? "#fff" }}>
                    {(isImageRef(b.visuals.assets.favicon) || isImageRef(b.visuals.assets.logo_light) || isImageRef(b.visuals.assets.logo_dark)) ? (
                      <img
                        src={(b.visuals.assets.favicon || b.visuals.assets.logo_light || b.visuals.assets.logo_dark)!}
                        alt={b.identity.name}
                        data-initial={b.identity.name.charAt(0)}
                      />
                    ) : (
                      b.identity.name.charAt(0)
                    )}
                  </div>
                  <div className="brand-card-text">
                    {/* a fixed two-line anatomy on every card: the name gets the full row; version, sources and the
                        domain share the meta line (the domain gives way first) */}
                    <div className="brand-card-title">
                      <b className="brand-card-name" title={b.identity.name}>{b.identity.name}</b>
                    </div>
                    <div className="brand-card-meta-row">
                      <div className="muted brand-card-meta">
                        <span className="brand-card-meta-fixed">
                          v{ob.rule_set_version} · {ob.sources.length} {ob.sources.length === 1 ? "source" : "sources"}
                        </span>
                        {host(b.source_url) && (
                          <span className="brand-card-host" title={host(b.source_url) ?? undefined}>
                            <span aria-hidden="true">{"\u00a0·\u00a0"}</span>
                            {host(b.source_url)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <section className="panel" style={{ maxWidth: 640 }}>
          <div className="panel-title">No brand files yet</div>
          <p className="muted" style={{ fontSize: 14, lineHeight: "20px" }}>
            Brands appear here once onboarding has written a master_brand.json. Reload this page after onboarding finishes.
          </p>
        </section>
      )}

      {loadErrors.length > 0 && (
        <section className="warn warn-danger">
          <b>Some brand files could not be read:</b>
          <ul>
            {loadErrors.map((e) => <li key={e} className="mono">{e}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
