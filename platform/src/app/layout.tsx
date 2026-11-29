import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import DashboardShell from "@/components/Dashboard";
import { loadBrands } from "@/lib/load-brand";
import "./globals.css";

// Inter is variable (wght 100–900); the opsz axis (14–32) gives the Display cut used for headings.
const sans = Inter({ subsets: ["latin", "latin-ext"], axes: ["opsz"], variable: "--font-inter", display: "swap" });
const mono = JetBrains_Mono({ subsets: ["latin", "latin-ext"], variable: "--font-jetbrains-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Markedown · Platform",
  description: "Brand kit and overview, driven by master_brand.json.",
};

// Read the files on every request, so a new onboarding export shows up on reload.
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { brands, errors } = await loadBrands();
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <DashboardShell brands={brands} loadErrors={errors}>
          {children}
        </DashboardShell>
      </body>
    </html>
  );
}
