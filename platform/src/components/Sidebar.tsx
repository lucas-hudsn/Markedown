import {
  Brain,
  ChevronsUpDown,
  FileText,
  Images,
  Layers,
  LayoutDashboard,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { PAGE_TO_ROUTE } from "@/lib/routes";
import type { MasterBrand } from "@/lib/types";
import { normalizeEngineUrl } from "./ArtifactViewer";
import type { Page } from "./Dashboard";
import { isImageRef } from "./ImagePreview";

const NAV: Exclude<Page, "Brands">[] = ["Overview", "Brand kit", "Design systems", "Artifacts", "Assets", "Memory"];

const NAV_ICON: Record<Exclude<Page, "Brands">, LucideIcon> = {
  Overview: LayoutDashboard,
  "Brand kit": Palette,
  "Design systems": Layers,
  Artifacts: FileText,
  Assets: Images,
  Memory: Brain,
};

interface Props {
  /** null when no brand file is loaded: every section but Brands is disabled. */
  brand: MasterBrand | null;
  page: Page;
  onPage: (p: Page) => void;
  full: boolean;
  onToggle: () => void;
  counts: Partial<Record<Page, string>>;
}

export function Sidebar({ brand, page, full, onToggle, counts }: Props) {
  return (
    <aside className="sidebar" data-collapsed={!full} style={{ width: full ? 216 : 64 }}>
      <div className="sidebar-logo">
        <Link href={PAGE_TO_ROUTE.Brands} className="plain sidebar-brand-link" title="All brands">
          <div className="logo-mark" aria-hidden>M<i>↓</i></div>
          {full && <div className="logo-word">Markedown</div>}
        </Link>
        <button
          type="button"
          className="plain sidebar-toggle"
          title={full ? "Collapse sidebar" : "Expand sidebar"}
          aria-label={full ? "Collapse sidebar" : "Expand sidebar"}
          aria-expanded={full}
          onClick={onToggle}
        >
          {full ? <PanelLeftClose size={16} strokeWidth={1.8} /> : <PanelLeftOpen size={16} strokeWidth={1.8} />}
        </button>
      </div>

      {NAV.map((label) => {
        const live = !!brand;
        const Icon = NAV_ICON[label];
        const inner = (
          <>
            <Icon className="nav-icon" size={17} strokeWidth={1.9} aria-hidden />
            {full && (
              <>
                <span style={{ flex: 1 }}>{label}</span>
                <span className="nav-count" data-alert={label === "Brand kit"}>{brand ? counts[label] : ""}</span>
              </>
            )}
          </>
        );
        if (!live) {
          return (
            <span key={label} className="plain nav-item" data-live={false} data-active={false} aria-disabled="true" title={full ? undefined : label}>
              {inner}
            </span>
          );
        }
        return (
          <Link
            key={label}
            href={PAGE_TO_ROUTE[label]}
            className="plain nav-item"
            data-live={true}
            data-active={page === label}
            title={full ? undefined : label}
          >
            {inner}
          </Link>
        );
      })}

      <Link href={PAGE_TO_ROUTE.Brands} className="plain brand-chip" title="All brands" data-active={page === "Brands"}>
        <div
          className="brand-avatar"
          style={
            brand
              ? { background: brand.visuals.colors.primary ?? "var(--color-accent)", color: brand.visuals.colors.background ?? "#fff", overflow: "hidden" }
              : { border: "1.5px dashed var(--color-neutral-500)", color: "var(--color-neutral-400)" }
          }
        >
          {brand && (isImageRef(brand.visuals.assets.favicon) || isImageRef(brand.visuals.assets.logo_dark) || isImageRef(brand.visuals.assets.logo_light)) ? (
            <img
              src={
                normalizeEngineUrl(
                  brand.visuals.assets.favicon || brand.visuals.assets.logo_dark || brand.visuals.assets.logo_light,
                ) ??
                (brand.visuals.assets.favicon || brand.visuals.assets.logo_dark || brand.visuals.assets.logo_light)!
              }
              alt={brand.identity.name}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : (
            brand ? brand.identity.name.charAt(0) : "+"
          )}
        </div>
        {full && (
          <>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--color-text)" }}>{brand ? brand.identity.name : "No brand yet"}</div>
              <div style={{ fontSize: 11, color: "var(--color-neutral-600)" }}>
                {brand ? `Brand file v${brand.onboarding.rule_set_version}` : "Run onboarding first"}
              </div>
            </div>
            <ChevronsUpDown size={14} strokeWidth={1.8} style={{ color: "var(--color-neutral-600)", flex: "none" }} aria-hidden />
          </>
        )}
      </Link>
    </aside>
  );
}
