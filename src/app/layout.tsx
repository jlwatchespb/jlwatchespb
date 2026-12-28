import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Zoom liberado (acessibilidade): campos usam fonte ≥ 16px para o iPhone não ampliar sozinho.
export const viewport: Viewport = {
  themeColor: "#0a0a0a",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  title: { default: "JL Watches", template: "%s · JL Watches" },
  description: "Sistema de vendas, estoque e recebimentos da JL Watches.",
  robots: { index: false, follow: false },
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "JL Watches",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="pt-BR"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      {/* Extensões do navegador (ex.: ColorZilla) acrescentam atributos ao body antes do React. */}
      <body suppressHydrationWarning className="min-h-full flex flex-col bg-[#0a0a0a] text-slate-100">
        {children}
      </body>
    </html>
  );
}
