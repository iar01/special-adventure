import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Do not advertise the framework in response headers.
  poweredByHeader: false,
  // Self-contained server bundle for the Docker image (Step 7).
  output: 'standalone',
};

export default nextConfig;
