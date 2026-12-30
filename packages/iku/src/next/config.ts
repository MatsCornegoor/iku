import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'

/** The studio shows the site in a frame, so the site itself may do that, and nobody else. */
const HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
]

/**
 * For `next.config.ts`: `export default withIku({ … })`. Keeps other sites from showing yours in a
 * frame, and keeps made-up addresses from filling the disk. Your own headers and cache handler win.
 */
export function withIku(config: NextConfig = {}): NextConfig {
  // Hosts such as these have a page cache of their own.
  const hosted = !!(process.env.VERCEL || process.env.NETLIFY)
  return {
    ...config,
    ...(!hosted && !config.cacheHandler && { cacheHandler: fileURLToPath(new URL('./cache-handler.js', import.meta.url)) }),
    // Uploaded files have stricter headers of their own.
    headers: async () => [{ source: '/((?!api/cms/media/file).*)', headers: HEADERS }, ...(await config.headers?.() ?? [])],
  }
}
