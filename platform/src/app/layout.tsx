import type { Metadata } from "next";
import { Caprasimo, Figtree } from "next/font/google";
import "./globals.css";

const heading = Caprasimo({ weight: "400", subsets: ["latin", "latin-ext"], variable: "--font-caprasimo" });
const body = Figtree({ weight: ["400", "600", "700"], subsets: ["latin", "latin-ext"], variable: "--font-figtree" });

export const metadata: Metadata = {
  title: "Markedown · Platform",
  description: "Brand kit and overview, driven by master_brand.json.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${heading.variable} ${body.variable}`}>
      <body>{children}</body>
    </html>
  );
}
