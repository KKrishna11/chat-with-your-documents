/** @type {import('next').NextConfig} */
const apiUrl = process.env.API_URL || 'http://localhost:4000';

const nextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  // Same-origin /api keeps the session cookie simple: no CORS, no token in JS.
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
