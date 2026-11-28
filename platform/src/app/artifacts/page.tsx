"use client";

import { ArtifactsPage } from "@/components/ArtifactsPage";
import { BrandsPage } from "@/components/BrandsPage";
import { useDashboard } from "@/components/Dashboard";

export default function ArtifactsRoute() {
  const { view, artifacts, ask, brands, activeId, loadErrors, selectBrand } = useDashboard();
  if (!view) {
    return <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={selectBrand} />;
  }
  return <ArtifactsPage brand={view} artifacts={artifacts} onAsk={ask} />;
}
