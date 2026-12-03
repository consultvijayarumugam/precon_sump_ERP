import type { NextConfig } from "next";

// Where this web server forwards /api/v1/* requests. The browser only ever
// talks to the web app (same origin), so phones on the LAN need no API URL
// and no CORS. Default: the API on this same machine.
const apiProxyTarget = process.env.API_PROXY_TARGET ?? "http://localhost:4000";

/**
 * Security headers on every page (and the proxied API): browsers always use https here,
 * the app is never shown inside another site's frame, no MIME sniffing, no full URLs sent to
 * other sites, and only the features the app uses: microphone (voice notes) and location
 * (site check-in), on this site only. No includeSubDomains/preload: it covers only this host.
 */
const SECURITY_HEADERS = [
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=(self), payment=(), usb=()" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: `${apiProxyTarget}/api/v1/:path*` }];
  },
  // LOCAL-NETWORK TESTING ONLY (`next dev`): let phones/laptops on the same
  // Wi-Fi load dev assets via the Mac's private IP. Covers the usual home/office
  // ranges so it keeps working when the IP changes. No effect on production builds.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*"],
  cacheComponents: true,
  partialPrefetching: true,
  // Keep the dev-only "N" badge away from the sidebar's bottom-left controls.
  devIndicators: { position: "bottom-right" },
  experimental: {
    // Proxied /api/v1 request bodies are buffered up to this size. File-library
    // uploads may be 10 MB plus form overhead; above the API's limit the API
    // answers with a clear "larger than 10 MB" message instead of a cut-off body.
    proxyClientMaxBodySize: "25mb",
    // The signed-in app renders client-side after a browser token check, so only
    // validate instant navigation on segments that opt in with `export const instant`.
    instantInsights: { validationLevel: "manual-warning" },
  },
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
