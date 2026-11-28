import { redirect } from "next/navigation";
import { loadBrands } from "@/lib/load-brand";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { brands } = await loadBrands();
  redirect(brands.length ? "/overview" : "/brands");
}
