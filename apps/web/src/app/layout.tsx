import type { Metadata } from "next";
import { Geist, Sora } from "next/font/google";
import { THEME_SCRIPT } from "@/lib/theme";
import "./globals.css";

// Self-hosted by next/font: no request to Google from the browser, no layout shift.
const geist = Geist({ subsets: ["latin"], variable: "--font-geist" });
const sora = Sora({ subsets: ["latin"], variable: "--font-sora" });

export const metadata: Metadata = {
  title: { default: "ConvoSphere", template: "%s | ConvoSphere" },
  description: "Rooms with live chat and video calls.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: the theme script may change data-theme before React hydrates.
    <html lang="en" data-theme="dark" className={`${geist.variable} ${sora.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
