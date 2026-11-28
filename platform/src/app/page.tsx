import Dashboard from "@/components/Dashboard";
import { loadBrands } from "@/lib/load-brand";

// Read the files on every request, so a new onboarding export shows up on reload.
export const dynamic = "force-dynamic";

export default async function Page() {
  const { brands, errors } = await loadBrands();
  return <Dashboard brands={brands} loadErrors={errors} />;
}
