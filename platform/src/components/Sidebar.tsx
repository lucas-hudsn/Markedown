import {
  BookMarked,
  ChevronsUpDown,
  FileText,
  Images,
  Layers,
  LayoutDashboard,
  PanelLeft,
  Palette,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { PAGE_TO_ROUTE } from "@/lib/routes";
import type { MasterBrand } from "@/lib/types";
import type { Page } from "./Dashboard";
import { Icon } from "./Icon";
import { isImageRef } from "./ImagePreview";

const NAV: Exclude<Page, "Brands">[] = ["Overview", "Brand kit", "Design systems", "Artifacts", "Assets", "Memory"];

const NAV_ICON: Record<Exclude<Page, "Brands">, LucideIcon> = {
  Overview: LayoutDashboard,
  "Brand kit": Palette,
  "Design systems": Layers,
  Artifacts: FileText,
  Assets: Images,
  Memory: BookMarked,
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
          <div className="logo-mark">m</div>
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
        const count = brand ? counts[label] ?? "" : "";
        const hasCount = count !== "" && count !== "0";
        // Every count chip is a neutral total. Brand kit's number means "fields missing", so it is not a count:
        // it becomes one 6px attention dot (the File health card says how many), the only mark on the rail.
        const alert = label === "Brand kit" && hasCount;
        const countTitle = alert ? `${count} fields missing` : hasCount ? `${count} ${label.toLowerCase()}` : undefined;
        const inner = (
          <>
            <span className="nav-glyph">
              <Icon icon={NavGlyph} className="nav-icon" size={14} />
              {!full && alert && <span className="nav-dot" data-alert="true" aria-hidden="true" />}
            </span>
            {full && (
              <>
                <span style={{ flex: 1 }}>{label}</span>
                {alert ? (
                  <span className="nav-attn" role="img" title={countTitle} aria-label={countTitle} />
                ) : (
                  <span className="nav-count" data-zero={count === "0"} title={countTitle}>{count}</span>
                )}
              </>
            )}
          </>
        );
        const collapsedTitle = full ? undefined : countTitle ? `${label} · ${countTitle}` : label;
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
              src={(brand.visuals.assets.favicon || brand.visuals.assets.logo_dark || brand.visuals.assets.logo_light)!}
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
