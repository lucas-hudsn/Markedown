"use client";

import { useRouter } from "next/navigation";
import { BrandsPage } from "@/components/BrandsPage";
import { useDashboard } from "@/components/Dashboard";
import { Overview } from "@/components/Overview";

export default function OverviewRoute() {
  const router = useRouter();
  const { view, health, artifacts, activity, navigate, saveV2Patch, ask, brands, activeId, loadErrors, selectBrand } =
    useDashboard();
  if (!view || !health) {
    return <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={selectBrand} />;
  }
  return (
    <Overview
      brand={view}
      health={health}
      artifacts={artifacts}
      activity={activity}
      onOpenBrand={() => navigate("Brand kit")}
      onOpenBrandTab={(tab) => router.push(`/brand-kit?tab=${encodeURIComponent(tab)}`)}
      onSaveV2Patch={saveV2Patch}
      onAsk={ask}
    />
  );
}
