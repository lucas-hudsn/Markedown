"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { BrandsPage } from "@/components/BrandsPage";
import { useDashboard } from "@/components/Dashboard";
import { DesignSystemsPage } from "@/components/DesignSystemsPage";

function DesignSystemsInner() {
  const params = useSearchParams();
  const { view, ask, brands, activeId, loadErrors, selectBrand } = useDashboard();
  if (!view) {
    return <BrandsPage brands={brands} activeId={activeId} loadErrors={loadErrors} onSelect={selectBrand} />;
  }
  return <DesignSystemsPage brand={view} initialDocId={params.get("doc")} onAsk={ask} />;
}

export default function DesignSystemsRoute() {
  return (
    <Suspense fallback={<div className="page muted">Loading design systems…</div>}>
      <DesignSystemsInner />
    </Suspense>
  );
}
