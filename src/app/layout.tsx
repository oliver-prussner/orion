import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ModuleNav } from "./_shell/module-nav";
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
  themeColor: "#0f172a",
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
        <aside className="border-b border-border md:w-56 md:shrink-0 md:border-r md:border-b-0">
          <Link href="/" className="block px-6 pt-4 text-lg font-semibold tracking-tight md:pt-6">
            Orion
          </Link>
          {/* Routes with dynamic segments (e.g. /research/[versionId]) only know the path at request time. */}
          <Suspense fallback={null}>
            <ModuleNav />
          </Suspense>
        </aside>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 focus:outline-none">{children}</main>
        <ScrollRegions />
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
