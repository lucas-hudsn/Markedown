"use client";

import { BrandsPage } from "@/components/BrandsPage";
import { useDashboard } from "@/components/Dashboard";
import { Overview } from "@/components/Overview";

export default function OverviewRoute() {
  const { view, health, activity, navigate, ask, brands, activeId, loadErrors, selectBrand } = useDashboard();
  if (!view || !health) {
    return <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={selectBrand} />;
  }
  return <Overview brand={view} health={health} activity={activity} onOpenBrand={() => navigate("Brand kit")} onAsk={ask} />;
}
