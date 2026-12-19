import type { NextConfig } from "next";

// Security headers for every response (CLAUDE.md §6, review follow-up #244). The policy
// names where scripts, styles, images and connections may come from. Scripts still
// allow 'unsafe-inline': Next.js inline scripts would need per-request nonces, which
// stop every page from having a cached static shell (cacheComponents), so that step is
// recorded as a known limitation in IMPLEMENTATION_NOTES. Development adds what
// hot reloading needs; production does not.
const isDev = process.env.NODE_ENV !== "production";
const supabaseOrigins = supabaseConnectSources(process.env.NEXT_PUBLIC_SUPABASE_URL);

/** The Supabase project (https and websocket) the browser may talk to, for passkeys. */
function supabaseConnectSources(url: string | undefined): string[] {
  if (!url) return [];
  try {
    const { host } = new URL(url);
    return [`https://${host}`, `wss://${host}`];
  } catch {
    return [];
  }
}

const CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  ["connect-src 'self'", ...supabaseOrigins, ...(isDev ? ["ws:", "wss:"] : [])].join(" "),
  "worker-src 'self'",
  "manifest-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const SECURITY_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Content-Security-Policy", value: CSP },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  experimental: {
    // CommSec statements are up to 5 MB (the import limit); the default is 1 MB.
    serverActions: { bodySizeLimit: "6mb" },
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
