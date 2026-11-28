import type { PageName } from "./copilot";

export const PAGE_TO_ROUTE: Record<PageName, string> = {
  Overview: "/overview",
  "Brand kit": "/brand-kit",
  Artifacts: "/artifacts",
  Assets: "/assets",
  Memory: "/memory",
  Brands: "/brands",
};

const ROUTE_TO_PAGE: Record<string, PageName> = {
  "/": "Overview",
  "/overview": "Overview",
  "/brand-kit": "Brand kit",
  "/artifacts": "Artifacts",
  "/assets": "Assets",
  "/memory": "Memory",
  "/brands": "Brands",
};

export function pageFromPathname(pathname: string): PageName {
  const clean = pathname.replace(/\/+$/, "") || "/";
  return ROUTE_TO_PAGE[clean] ?? "Overview";
}
