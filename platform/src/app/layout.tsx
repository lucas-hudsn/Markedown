import type { Metadata } from "next";
import { Caprasimo, Figtree } from "next/font/google";
import DashboardShell from "@/components/Dashboard";
import { loadBrands } from "@/lib/load-brand";
import "./globals.css";

const heading = Caprasimo({ weight: "400", subsets: ["latin", "latin-ext"], variable: "--font-caprasimo" });
const body = Figtree({ weight: ["400", "600", "700"], subsets: ["latin", "latin-ext"], variable: "--font-figtree" });

export const metadata: Metadata = {
  title: "Markedown · Platform",
  description: "Brand kit and overview, driven by master_brand.json.",
};

// Read the files on every request, so a new onboarding export shows up on reload.
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { brands, errors } = await loadBrands();
  return (
    <html lang="en" className={`${heading.variable} ${body.variable}`}>
      <body>
        <DashboardShell brands={brands} loadErrors={errors}>
          {children}
        </DashboardShell>
      </body>
    </html>
  );
}
