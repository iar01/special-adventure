import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV !== 'production';

/*
 * Content Security Policy. Next.js App Router injects inline bootstrap scripts, so 'unsafe-inline' is
 * required for scripts unless every page is rendered dynamically with a per-request nonce — a
 * deliberate trade-off (documented in docs/SECURITY.md). Everything else is locked to this origin;
 * framing is forbidden. Dev additionally needs eval + websockets for hot reload.
 */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  `connect-src 'self'${isDev ? ' ws:' : ''}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: contentSecurityPolicy },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  ...(isDev
    ? []
    : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]),
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Do not advertise the framework in response headers.
  poweredByHeader: false,
  // Self-contained server bundle for the Docker image (Step 7).
  output: 'standalone',
  // Node-only libraries with native/dynamic requires: load at runtime instead of bundling.
  serverExternalPackages: ['pg-boss', 'pino'],
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // API responses carry live operational data: never cache them.
      { source: '/api/:path*', headers: [{ key: 'Cache-Control', value: 'no-store' }] },
    ];
  },
};

export default nextConfig;
