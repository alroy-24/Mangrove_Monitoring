import type { Metadata } from "next";
import "./globals.css";
import Navbar from "@/components/navbar";
import { LanguageProvider } from "@/lib/i18n";
import AssistantPanel from "@/components/assistant-panel";

export const metadata: Metadata = {
  title: "Mangrove Monitor — India",
  description: "Monitors, forecasts and explains mangrove loss across India's mangrove belts from satellite data, with live Sentinel alerts and restoration sites.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-background text-foreground antialiased">
        <LanguageProvider>
          <Navbar />
          <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
            {children}
          </main>
          <AssistantPanel />
        </LanguageProvider>
      </body>
    </html>
  );
}
