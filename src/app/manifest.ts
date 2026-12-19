import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Orion",
    short_name: "Orion",
    description: "Investment research, valuation and portfolio management.",
    lang: "en-AU",
    dir: "ltr",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#ffffff",
    theme_color: "#0f172a",
    categories: ["finance", "productivity"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
    // Share a link from another app (Android, desktop Chrome) into Orion as a sourced event (#199).
    share_target: { action: "/share", method: "GET", params: { title: "title", text: "text", url: "url" } },
    // Long-press (Android) or right-click (desktop) on the installed app icon.
    shortcuts: [
      { name: "Portfolio", url: "/portfolio", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
      { name: "Research", url: "/research", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
      { name: "Watchlists", url: "/watchlists", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
