import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Markedown · Onboarding",
  description: "Voice-guided brand onboarding: company, document plan, files, decisions.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,100..900&family=JetBrains+Mono:wght@400..700&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
