import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import localFont from "next/font/local";
import { Suspense } from "react";
import { applyLook } from "./_shell/look";
import { BottomBar, SideMenu } from "./_shell/main-menu";
import { Motion } from "./_shell/motion";
import { PullToRefresh } from "./_shell/pull-to-refresh";
import { ScrollRegions } from "./_shell/scroll-regions";
import { SharedPieces } from "./_shell/shared-pieces";
import { ServiceWorkerRegistration } from "./_shell/service-worker-registration";
import "./globals.css";

// Downloaded when the app is built and served by Orion itself, so no page asks Google for them.
const sans = Geist({ subsets: ["latin"], variable: "--font-geist" });
const mono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" });
// Only the comma and the point of Geist (SIL Open Font License), used inside figures; see --font-mono in globals.css.
const marks = localFont({
  src: "./fonts/figure-marks.woff2",
  variable: "--font-figure-marks",
  weight: "100 900",
  adjustFontFallback: false,
  declarations: [{ prop: "unicode-range", value: "U+2C, U+2E" }],
});

export const metadata: Metadata = {
  title: { default: "Orion", template: "%s · Orion" },
  description: "Investment research, valuation and portfolio management.",
  applicationName: "Orion",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  // Lets the bottom bar reach under the iPhone home bar; its padding keeps the buttons clear of it.
  viewportFit: "cover",
  themeColor: "#0d0f11",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-AU" className={`${sans.variable} ${mono.variable} ${marks.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        {/* Before the first paint, so the screen never flashes the other version. */}
        <script dangerouslySetInnerHTML={{ __html: applyLook }} />
      </head>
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
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] md:pl-0 pt-[env(safe-area-inset-top)] pb-[calc(3.5rem+env(safe-area-inset-bottom))] focus:outline-none md:pb-0">{children}</main>
        <Suspense fallback={null}>
          <BottomBar />
        </Suspense>
        <PullToRefresh />
        <ScrollRegions />
        <SharedPieces />
        <Suspense fallback={null}>
          <Motion />
        </Suspense>
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}
