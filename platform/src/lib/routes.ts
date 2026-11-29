import type { PageName } from "./copilot";

export const PAGE_TO_ROUTE: Record<PageName, string> = {
  Overview: "/overview",
  "Brand kit": "/brand-kit",
  "Design systems": "/design-systems",
  Artifacts: "/artifacts",
  Assets: "/assets",
  Memory: "/memory",
  "Brand graph": "/brand-graph",
  Integrations: "/integrations",
  Brands: "/brands",
};

const ROUTE_TO_PAGE: Record<string, PageName> = {
  "/": "Overview",
  "/overview": "Overview",
  "/brand-kit": "Brand kit",
  "/design-systems": "Design systems",
  "/artifacts": "Artifacts",
  "/assets": "Assets",
  "/memory": "Memory",
  "/brand-graph": "Brand graph",
  "/integrations": "Integrations",
  "/brands": "Brands",
};

export function pageFromPathname(pathname: string): PageName {
  const clean = pathname.replace(/\/+$/, "") || "/";
  return ROUTE_TO_PAGE[clean] ?? "Overview";
}
