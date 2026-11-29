"use client";

import { BrandsPage } from "@/components/BrandsPage";
import { useDashboard } from "@/components/Dashboard";
import { IntegrationsPage } from "@/components/IntegrationsPage";

export default function IntegrationsRoute() {
  const { view, brands, activeId, loadErrors, selectBrand } = useDashboard();
  if (!view) {
    return <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={selectBrand} />;
  }
  return <IntegrationsPage brand={view} />;
}
