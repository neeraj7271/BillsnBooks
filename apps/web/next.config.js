const isDev = process.env.NODE_ENV !== 'production';
const apiOrigin = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').origin;
  } catch {
    return 'http://localhost:4000';
  }
})();

// Content-Security-Policy: scripts and API calls only from this app and the
// API, so an injected script cannot load code or send data elsewhere.
// 'unsafe-inline' scripts are needed by Next.js without a nonce setup;
// 'unsafe-eval' only in development (React Refresh).
// Cashfree checkout: its JS SDK, its API calls and its payment pages/frames.
const cashfree = 'https://sdk.cashfree.com https://*.cashfree.com';

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''} https://sdk.cashfree.com`,
  "style-src 'self' 'unsafe-inline'",
  // https: because companies may use a logo hosted on their own site.
  `img-src 'self' data: blob: https: ${apiOrigin}`,
  "font-src 'self' data:",
  `connect-src 'self' ${apiOrigin} ${cashfree}${isDev ? ' ws: wss:' : ''}`,
  `frame-src 'self' blob: ${cashfree}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  `form-action 'self' ${cashfree}`,
  "frame-ancestors 'none'",
].join('; ');

const securityHeaders = [
  { key: 'Content-Security-Policy', value: csp },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  ...(isDev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]),
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  transpilePackages: ['@platform/ui', '@platform/shared-types'],
  reactStrictMode: true,
  async redirects() {
    return [
      {
        source: '/practice/reviews',
        destination: '/practice/jobs?tab=review',
        permanent: false,
      },
      {
        source: '/practice/tasks',
        destination: '/practice/jobs?tab=tasks',
        permanent: false,
      },
      {
        source: '/practice/workload',
        destination: '/practice/capacity',
        permanent: false,
      },
    ];
  },
};

module.exports = nextConfig;

