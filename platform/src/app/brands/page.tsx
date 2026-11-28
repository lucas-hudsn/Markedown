"use client";

import { BrandsPage } from "@/components/BrandsPage";
import { useDashboard } from "@/components/Dashboard";

export default function BrandsRoute() {
  const { brands, activeId, loadErrors, selectBrand } = useDashboard();
  return <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={selectBrand} />;
}
