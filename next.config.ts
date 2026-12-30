import type { NextConfig } from 'next'
const config: NextConfig = {
  turbopack: { root: import.meta.dirname },
  async headers() { return [{ source: '/:path*', headers: [{ key: 'X-Frame-Options', value: 'DENY' }, { key: 'X-Content-Type-Options', value: 'nosniff' }, { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }, { key: 'X-Robots-Tag', value: 'noindex, nofollow' }] }] },
}
export default config
