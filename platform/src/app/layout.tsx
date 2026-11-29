import type { Metadata } from "next";
import DashboardShell from "@/components/Dashboard";
import { loadBrands } from "@/lib/load-brand";
import "./globals.css";
import "@/components/embed.css";

export const metadata: Metadata = {
  title: "Markedown · Platform",
  description: "Brand kit and overview, driven by master_brand.json.",
};

// Read the files on every request, so a new onboarding export shows up on reload.
export const dynamic = "force-dynamic";

const EMBED_PREPAINT_SCRIPT = `try{if(window.self!==window.top||/[?&]embed=1(?:&|$)/.test(window.location.search)||window.sessionStorage.getItem("markedown:embed")==="1"){document.documentElement.dataset.embedded="true";}}catch(e){document.documentElement.dataset.embedded="true";}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const { brands, errors } = await loadBrands();
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,100..900&family=JetBrains+Mono:wght@400..700&display=swap"
        />
        <script dangerouslySetInnerHTML={{ __html: EMBED_PREPAINT_SCRIPT }} />
      </head>
      <body>
        <DashboardShell brands={brands} loadErrors={errors}>
          {children}
        </DashboardShell>
      </body>
    </html>
  );
}
