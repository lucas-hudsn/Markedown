import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Markedown · Onboarding",
  description: "Voice-guided brand onboarding: company, document plan, files, decisions.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
