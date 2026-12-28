import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { BottomBar, SideMenu } from "./_shell/main-menu";
import { Motion } from "./_shell/motion";
import { ScrollRegions } from "./_shell/scroll-regions";
import { ServiceWorkerRegistration } from "./_shell/service-worker-registration";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Orion", template: "%s · Orion" },
  description: "Investment research, valuation and portfolio management.",
  applicationName: "Orion",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  // Lets the bottom bar reach under the iPhone home bar; its padding keeps the buttons clear of it.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f2f5f9" },
    { media: "(prefers-color-scheme: dark)", color: "#0a1322" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-AU" className="h-full antialiased">
      <body className="flex min-h-full flex-col md:flex-row">
        <a
          href="#main"
          className="sr-only rounded-md bg-accent px-4 py-2 text-sm text-accent-foreground focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50"
        >
          Skip to main content
        </a>
        {/* Routes with dynamic segments (e.g. /research/[versionId]) only know the path at request time. */}
        <Suspense fallback={<div className="hidden w-60 shrink-0 md:block" />}>
          <SideMenu />
        </Suspense>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 pt-[env(safe-area-inset-top)] pb-[calc(3.5rem+env(safe-area-inset-bottom))] focus:outline-none md:pb-0">{children}</main>
        <Suspense fallback={null}>
          <BottomBar />
        </Suspense>
        <ScrollRegions />
        <Suspense fallback={null}>
          <Motion />
        </Suspense>
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
