import { fileURLToPath } from 'node:url'
import type { NextConfig } from 'next'

/** The studio shows the site in a frame, so the site itself may do that, and nobody else. */
const HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
]

type Images = NonNullable<NextConfig['images']>
type Pattern = NonNullable<Images['remotePatterns']>[number]
/** Next.js refuses to read images from these, unless the site allows it. */
const PRIVATE = /^(localhost|.+\.localhost|\[.+\]|0\..+|127\..+|10\..+|192\.168\..+|169\.254\..+|172\.(1[6-9]|2\d|3[01])\..+)$/
const GLOB = /[*?![\](){}]/

/** The start of every address that a pattern allows, if it is that simple. */
function startOf({ protocol, hostname, port, pathname = '/**' }: Pattern): string | undefined {
  const folder = pathname.endsWith('/**') ? pathname.slice(0, -2) : '*'
  return protocol && !GLOB.test(hostname + folder) ? `${protocol.replace(/:$/, '')}://${hostname}${port ? `:${port}` : ''}${folder}` : undefined
}

/** Lets `next/image` read the files of the CMS, next to what the site allows itself. */
function imagesOf(images: Images = {}): { images: Images; sources: string } {
  const address = process.env.S3_PUBLIC_URL?.trim() ?? ''
  const url = URL.canParse(address) ? new URL(address) : undefined
  const reachable = (hostname: string) => images.dangerouslyAllowLocalIP || !PRIVATE.test(hostname)
  const remotePatterns: Pattern[] = [
    ...(images.remotePatterns ?? []),
    ...(url && /^https?:$/.test(url.protocol) && reachable(url.hostname)
      ? [{ protocol: url.protocol.slice(0, -1) as 'http' | 'https', hostname: url.hostname, port: url.port, pathname: `${url.pathname.replace(/\/$/, '')}/**`, search: '' }] : []),
  ]
  return {
    images: {
      ...images, remotePatterns,
      // Without this setting, Next.js allows every file of the site itself.
      ...(images.localPatterns && { localPatterns: [...images.localPatterns, ...['media/file', 'plugins/seo/image'].map((folder) => ({ pathname: `/api/cms/${folder}/**`, search: '' }))] }),
    },
    // A loader of the site's own decides for itself.
    sources: images.loaderFile || (images.loader && images.loader !== 'default') ? '*' : remotePatterns.filter((p) => reachable(p.hostname)).map(startOf).filter(Boolean).join(' '),
  }
}

/**
 * For `next.config.ts`: `export default withIku({ … })`. Keeps other sites from showing yours in a
 * frame, keeps made-up addresses from filling the disk, and lets `next/image` resize the files of
 * the CMS. Your own headers, image settings and cache handler stay.
 */
export function withIku(config: NextConfig = {}): NextConfig {
  // Hosts such as these have a page cache of their own.
  const hosted = !!(process.env.VERCEL || process.env.NETLIFY)
  const { images, sources } = imagesOf(config.images)
  // Next.js keeps cached data from one build to the next, and content may have changed in between. Its other processes get the same value.
  process.env.IKU_BUILD ??= Date.now().toString(36)
  return {
    ...config, images,
    // Next.js puts this in the build, so `CmsImage` knows which addresses the server will accept.
    env: { ...config.env, IKU_IMAGE_SOURCES: sources, IKU_BUILD: process.env.IKU_BUILD },
    ...(!hosted && !config.cacheHandler && { cacheHandler: fileURLToPath(new URL('./cache-handler.js', import.meta.url)) }),
    // Uploaded files have stricter headers of their own.
    headers: async () => [{ source: '/((?!api/cms/media/file).*)', headers: HEADERS }, ...(await config.headers?.() ?? [])],
  }
}
