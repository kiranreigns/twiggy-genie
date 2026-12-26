import type { Metadata, Viewport } from "next";
import "@fontsource-variable/anek-latin/wdth.css";
import "./globals.css";

export const metadata: Metadata = { title: "Twiggy Genie", description: "Say what you're craving. Genie finds it, checks it is safe for you, and orders it." };
export const viewport: Viewport = { themeColor: "#ffc21a", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
