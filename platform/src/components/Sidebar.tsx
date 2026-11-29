import {
  BookMarked,
  ChevronsUpDown,
  FileText,
  Images,
  Layers,
  LayoutDashboard,
  Network,
  PanelLeft,
  Palette,
  Plug,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { PAGE_TO_ROUTE } from "@/lib/routes";
import type { MasterBrand } from "@/lib/types";
import { normalizeEngineUrl } from "./ArtifactViewer";
import type { Page } from "./Dashboard";
import { Icon } from "./Icon";
import { isImageRef } from "./ImagePreview";
import { LogoMark } from "./Logo";

const NAV: Exclude<Page, "Brands">[] = [
  "Overview",
  "Brand kit",
  "Design systems",
  "Artifacts",
  "Assets",
  "Memory",
  "Brand graph",
  "Integrations",
];

const NAV_ICON: Record<Exclude<Page, "Brands">, LucideIcon> = {
  Overview: LayoutDashboard,
  "Brand kit": Palette,
  "Design systems": Layers,
  Artifacts: FileText,
  Assets: Images,
  Memory: BookMarked,
  "Brand graph": Network,
  Integrations: Plug,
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
          <LogoMark />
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
          {/* on a phone the expanded sidebar is a drawer: its toggle reads as "close" (X), like the Copilot sheet */}
          <Icon icon={PanelLeft} size={16} className="toggle-panel" />
          <Icon icon={X} size={16} className="toggle-close" />
        </button>
      </div>

      {NAV.map((label) => {
        const live = !!brand;
        const NavGlyph = NAV_ICON[label];
        const inner = (
          <>
            <span className="nav-glyph">
              <Icon icon={NavGlyph} className="nav-icon" size={14} />
            </span>
            {full && (
              <>
                <span style={{ flex: 1 }}>{label}</span>
                <span className="nav-count" data-alert={label === "Brand kit"}>{brand ? counts[label] : ""}</span>
              </>
            )}
          </>
        );
        const collapsedTitle = full ? undefined : label;
        if (!live) {
          return (
            <span key={label} className="plain nav-item" data-live={false} data-active={false} aria-disabled="true" title={collapsedTitle}>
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
            title={collapsedTitle}
          >
            {inner}
          </Link>
        );
      })}

      <Link href={PAGE_TO_ROUTE.Brands} className="plain brand-chip" title="All brands" data-active={page === "Brands"}>
        <div
          className={brand ? "brand-avatar" : "brand-avatar brand-avatar-empty"}
          style={
            brand
              ? { ["--avatar-fill" as string]: brand.visuals.colors.primary ?? "var(--color-neutral-700)", color: brand.visuals.colors.background ?? "#fff" }
              : undefined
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
              data-initial={brand.identity.name.charAt(0)}
            />
          ) : (
            brand ? brand.identity.name.charAt(0) : "+"
          )}
        </div>
        {full && (
          <>
            <div className="brand-chip-text">
              <div className="brand-chip-name">{brand ? brand.identity.name : "No brand yet"}</div>
              <div className="brand-chip-meta">
                {brand ? `Brand file v${brand.onboarding.rule_set_version}` : "Run onboarding first"}
              </div>
            </div>
            <Icon icon={ChevronsUpDown} size={14} className="brand-chip-caret" />
          </>
        )}
      </Link>
    </aside>
  );
}
