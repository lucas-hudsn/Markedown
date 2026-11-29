"use client";

import { BrandsPage } from "@/components/BrandsPage";
import { useDashboard } from "@/components/Dashboard";
import { MemoryPage } from "@/components/MemoryPage";

export default function MemoryRoute() {
  const {
    view,
    fileRuleCount,
    paused,
    togglePause,
    openEditor,
    saveV2Patch,
    ask,
    activity,
    brands,
    activeId,
    loadErrors,
    selectBrand,
  } = useDashboard();
  if (!view) {
    return <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={selectBrand} />;
  }
  return (
    <MemoryPage
      brand={view}
      fileRuleCount={fileRuleCount}
      paused={paused}
      onTogglePause={togglePause}
      onEdit={openEditor}
      onSaveV2Patch={saveV2Patch}
      onAsk={ask}
      activity={activity}
    />
  );
}
