"use client";

import { BrandKit } from "@/components/BrandKit";
import { BrandsPage } from "@/components/BrandsPage";
import { useDashboard } from "@/components/Dashboard";

export default function BrandKitRoute() {
  const {
    brand,
    view,
    pending,
    health,
    openEditor,
    stageEdit,
    saveV2Patch,
    openJson,
    ask,
    brands,
    activeId,
    loadErrors,
    selectBrand,
    editingPath,
  } = useDashboard();
  if (!brand || !view || !health) {
    return <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={selectBrand} />;
  }
  return (
    <BrandKit
      brand={brand}
      view={view}
      pending={pending}
      health={health}
      onEdit={openEditor}
      onStageEdit={stageEdit}
      onSaveV2Patch={saveV2Patch}
      onOpenJson={openJson}
      onAsk={ask}
      editingPath={editingPath}
    />
  );
}
