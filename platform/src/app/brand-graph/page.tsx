"use client";

import { BrandGraphPage } from "@/components/BrandGraphPage";
import { BrandsPage } from "@/components/BrandsPage";
import { useDashboard } from "@/components/Dashboard";

export default function BrandGraphRoute() {
  const { view, ask, brands, activeId, loadErrors, selectBrand } = useDashboard();
  if (!view) {
    return <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={selectBrand} />;
  }
  return <BrandGraphPage brand={view} onAsk={ask} />;
}
