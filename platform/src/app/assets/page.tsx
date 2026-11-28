"use client";

import { AssetsPage } from "@/components/AssetsPage";
import { BrandsPage } from "@/components/BrandsPage";
import { useDashboard } from "@/components/Dashboard";

export default function AssetsRoute() {
  const {
    view,
    generated,
    generatingKinds,
    generateVisual,
    assignAsset,
    openEditor,
    saveV2Patch,
    brands,
    activeId,
    loadErrors,
    selectBrand,
  } = useDashboard();
  if (!view) {
    return <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={selectBrand} />;
  }
  return (
    <AssetsPage
      brand={view}
      generated={generated}
      generatingKinds={generatingKinds}
      onGenerate={generateVisual}
      onAssignAsset={assignAsset}
      onEdit={openEditor}
      onSaveV2Patch={saveV2Patch}
    />
  );
}
