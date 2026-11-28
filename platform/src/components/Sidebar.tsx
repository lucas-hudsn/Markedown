import type { MasterBrand } from "@/lib/types";
import type { Page } from "./Dashboard";

const NAV: Exclude<Page, "Brands">[] = ["Overview", "Brand kit", "Artifacts", "Assets", "Memory"];

interface Props {
  /** null when no brand file is loaded: every section but Brands is disabled. */
  brand: MasterBrand | null;
  page: Page;
  onPage: (p: Page) => void;
  full: boolean;
  counts: Partial<Record<Page, string>>;
}

export function Sidebar({ brand, page, onPage, full, counts }: Props) {
  return (
    <aside className="sidebar" style={{ width: full ? 216 : 64 }}>
      <div className="sidebar-logo">
        <div className="logo-mark">m</div>
        {full && <div className="logo-word">Markedown</div>}
      </div>

      {NAV.map((label) => {
        const live = !!brand;
        return (
          <button
            key={label}
            className="plain nav-item"
            data-live={live}
            data-active={page === label}
            aria-disabled={!live}
            title={full ? undefined : label}
            onClick={() => live && onPage(label)}
          >
            <span className="dot" />
            {full && (
              <>
                <span style={{ flex: 1 }}>{label}</span>
                <span className="nav-count" data-alert={label === "Brand kit"}>{brand ? counts[label] : ""}</span>
              </>
            )}
          </button>
        );
      })}

      <button className="plain brand-chip" title="All brands" data-active={page === "Brands"} onClick={() => onPage("Brands")}>
        <div
          className="brand-avatar"
          style={
            brand
              ? { background: brand.visuals.colors.primary ?? "var(--color-accent)", color: brand.visuals.colors.background ?? "#fff" }
              : { border: "1.5px dashed var(--color-neutral-500)", color: "var(--color-neutral-400)" }
          }
        >
          {brand ? brand.identity.name.charAt(0) : "+"}
        </div>
        {full && (
          <>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--color-neutral-100)" }}>{brand ? brand.identity.name : "No brand yet"}</div>
              <div style={{ fontSize: 11, color: "var(--color-neutral-500)" }}>
                {brand ? `Brand file v${brand.onboarding.rule_set_version}` : "Run onboarding first"}
              </div>
            </div>
            <span aria-hidden style={{ fontSize: 13, color: "var(--color-neutral-500)" }}>⇅</span>
          </>
        )}
      </button>
    </aside>
  );
}
