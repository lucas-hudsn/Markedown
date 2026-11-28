"use client";

import { AssetsPage } from "@/components/AssetsPage";
import { BrandsPage } from "@/components/BrandsPage";
import { useDashboard } from "@/components/Dashboard";

export default function AssetsRoute() {
  const { view, generated, generateVisual, openEditor, brands, activeId, loadErrors, selectBrand } = useDashboard();
  if (!view) {
    return <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={selectBrand} />;
  }
  return <AssetsPage brand={view} generated={generated} onGenerate={generateVisual} onEdit={openEditor} />;
}
